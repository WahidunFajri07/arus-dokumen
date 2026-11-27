import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {validate,type WorkView} from '../shared/domain.ts';
import {letterDate} from '../shared/letter-data.ts';
import {correctionGuidance} from '../shared/correction-guidance.ts';
import {sharedSetupGroups} from '../shared/workflow.ts';
import {legacyWorkWorkbook} from './fixtures/workbooks.ts';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-adaptive-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts');
const {db,records}=await import('../server/store.ts');
const {inspectBook,parseWorks}=await import('../server/importer.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
after(async()=>{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();rmSync(scratch,{recursive:true,force:true});});
async function request(url:string,method='GET',body?:unknown,session=cookie){const res=await fetch(base+url,{method,headers:{Cookie:session,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {res,data:await res.json() as any};}
async function ok(url:string,method='GET',body?:unknown){const r=await request(url,method,body);assert.equal(r.res.status,200,JSON.stringify(r.data));return r.data;}
function workbook(headers:string[],rows:(string|number|null)[][],prefix:(string|number|null)[][]=[]){const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([...prefix,headers,...rows]),'Pekerjaan');return XLSX.write(b,{type:'buffer',bookType:'xlsx'}) as Buffer;}
async function upload(bytes:Buffer,session=cookie){const form=new FormData();form.append('file',new Blob([new Uint8Array(bytes)]),'WO.xlsx');const res=await fetch(base+'/imports/inspect',{method:'POST',headers:{Cookie:session,'X-Requested-With':'arus'},body:form});assert.equal(res.status,200);return res.json() as Promise<any>;}
const headers=['Work Order','Unit ULP','Customer','Pelaksana','Uraian Pekerjaan','Tanggal BA PT','Referensi Kontrak'];
const values=[['WO-A','CIREBON KOTA','PELANGGAN A','VENDOR A','PEKERJAAN A','03/02/2026','SPK-A'],['WO-B','CIREBON KOTA','PELANGGAN B','VENDOR B','PEKERJAAN B','03/02/2026','SPK-B']];

test('adaptive import persists owner mapping, follows reordered headers, refreshes previews and rejects conflicting columns atomically',async()=>{
  const setup=await request('/auth/setup','POST',{name:'ADAPTIVE ADMIN',email:'adaptive@arus.test',password:'adaptive-test-password'});cookie=setup.res.headers.get('set-cookie')!.split(';')[0];
  const inspected=await upload(workbook(headers,values)),s=inspected.sheets[0];
  assert.equal(s.mapping.wo,'A');assert.equal(s.mapping.vendor,'D');assert.equal(s.mapping.startDate,'F');
  const imported=await ok('/imports','POST',{uploadId:inspected.id,sheet:s.name,headerRow:s.headerRow,mapping:{...s.mapping,spkFull:'G',jtr:''},profileName:'WO kantor'});
  assert.equal(imported.count,2);
  const works=records().filter(w=>w.batchId===imported.id);assert.equal(letterDate(works[0]).value,'2026-02-03');assert.equal(works[0].supplement.spkFull,'SPK-A');assert.equal(works[0].raw.jtr,null);
  const order=[6,3,0,5,1,4,2],reordered=await upload(workbook(order.map(i=>headers[i]),values.map(r=>order.map(i=>r[i]))));
  const saved=reordered.sheets[0].savedProfile;assert.equal(saved.name,'WO kantor');assert.equal(saved.mapping.spkFull,'A');assert.equal(saved.mapping.wo,'C');
  const before=records().length;
  const bad=await request('/imports','POST',{uploadId:reordered.id,sheet:'Pekerjaan',headerRow:1,mapping:{...saved.mapping,vendor:'C'}});assert.equal(bad.res.status,400);assert.equal(records().length,before);
  const wrong=await request('/imports','POST',{uploadId:reordered.id,sheet:'Pekerjaan',headerRow:1,mapping:{...saved.mapping,wo:'ZZ'}});assert.equal(wrong.res.status,400);
  const prefixed=await upload(workbook(headers,values,[['Laporan WO'],['Periode 2026']]));
  const rescanned=await ok(`/imports/${prefixed.id}/inspect-sheet`,'POST',{sheet:'Pekerjaan',headerRow:3});assert.equal(rescanned.headerRow,3);assert.equal(rescanned.preview[0].row,4);assert.equal(rescanned.savedProfile.name,'WO kantor');
  assert.equal((await request(`/imports/${prefixed.id}/inspect-sheet`,'POST',{sheet:'Pekerjaan',headerRow:999})).res.status,400);
  const dupe=await upload(workbook([...headers,'WO'],values.map(r=>[...r,'OTHER'])));assert.equal(dupe.sheets[0].mapping.wo,undefined);assert.deepEqual(dupe.sheets[0].ambiguous.wo,['A','H']);
  const exactDupe=await upload(workbook([...headers,'Work Order'],values.map(r=>[...r,'OTHER'])));
  assert.equal((await request('/imports','POST',{uploadId:exactDupe.id,sheet:'Pekerjaan',headerRow:1,mapping:{...exactDupe.sheets[0].mapping,wo:'A'},profileName:'Ambigu'})).res.status,400);assert.equal(records().length,before);
  await ok('/admin/users','POST',{name:'OTHER OPERATOR',email:'other-adaptive@arus.test',password:'other-test-password',roles:['operator'],units:['CIREBON KOTA']});
  const login=await request('/auth/login','POST',{email:'other-adaptive@arus.test',password:'other-test-password'}),other=login.res.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await upload(workbook(headers,values),other)).sheets[0].savedProfile,undefined);
  assert.equal((await request(`/imports/${prefixed.id}/inspect-sheet`,'POST',{sheet:'Pekerjaan',headerRow:3},other)).res.status,404);
});

test('shared data fills manual names, rejects date changes and updates only affected records',async()=>{
  let ws=await ok('/workspace?mode=pt');
  const p=ws.profiles.find((p:any)=>p.ulp==='CIREBON KOTA');const {id,version,...body}=p;
  await ok('/profiles/'+id,'PUT',{...body,office:'KANTOR UJI',code:'UJI',confirmed:true,unitsConfirmed:true});
  ws=await ok('/workspace?mode=pt');
  await ok('/records/'+ws.records[1].id,'PATCH',{revision:ws.records[1].revision,supplement:{makerName:'NAMA MANUAL'}});
  ws=await ok('/workspace?mode=pt');
  const input={ids:ws.records.map((w:any)=>w.id),revisions:Object.fromEntries(ws.records.map((w:any)=>[w.id,w.revision])),mode:'pt',supplement:{makerName:'NAMA DARI ISIAN BERSAMA'},fillEmptyOnly:true,fromProfiles:true};
  const plan=await ok('/records/shared-data','POST',input);
  assert.equal(plan.count,1);assert.equal(plan.fieldCount,1);assert.equal(records()[0].supplement.makerName,'');
  assert.equal((await request('/records/shared-data','POST',{...input,supplement:{numberPT:'SAMA'}})).res.status,400);
  assert.equal((await request('/records/shared-data','POST',{...input,supplement:{dateSTOP:'2026-03-10'}})).res.status,400);
  assert.equal((await request('/records/shared-data','POST',{...input,supplement:{datePT:'2026-02-30'}})).res.status,400);
  const current=(await ok('/workspace')).profiles.find((p:any)=>p.id===id);const {id:ignore,version:ignoreVersion,...update}=current;
  await ok('/profiles/'+id,'PUT',{...update,office:'KANTOR BARU'});
  assert.equal((await request('/records/shared-data','POST',{...input,apply:true,planHash:plan.planHash})).res.status,409);
  ws=await ok('/workspace?mode=pt');input.revisions=Object.fromEntries(ws.records.map((w:any)=>[w.id,w.revision]));
  const fresh=await ok('/records/shared-data','POST',input);await ok('/records/shared-data','POST',{...input,apply:true,planHash:fresh.planHash});
  const updated=records();assert.equal(updated[0].supplement.makerName,'NAMA DARI ISIAN BERSAMA');assert.equal(updated[1].supplement.makerName,'NAMA MANUAL');assert.equal(updated[1].revision,input.revisions[updated[1].id]);assert.equal(updated[0].approval,null);
  const repeat=await ok('/records/shared-data','POST',{...input,revisions:Object.fromEntries(updated.map(w=>[w.id,w.revision]))});assert.equal(repeat.count,0);
});

test('missing source references do not mean zero or remove final document requirements; shared setup is grouped',()=>{
  const work=records()[0],issues=validate(work,{templates:[],duplicate:false,mode:'pt'});
  assert(!issues.some(i=>i.code==='V-09'));assert(!issues.some(i=>i.field==='startDate'||i.field==='endDate'));assert(issues.some(i=>i.field==='datePT')===false);assert(issues.some(i=>i.field==='numberPT'));assert(issues.some(i=>i.field==='assets'));assert(!issues.some(i=>i.field==='party1Name'));
  const views=records().map(w=>({...w,issues:validate(w,{templates:[],duplicate:false,mode:'pt'}),status:'error' as const}));
  const groups=sharedSetupGroups(views);assert.equal(groups.length,2);assert.equal(groups.find(g=>g.ulp==='CIREBON KOTA')!.count,2);assert.equal(groups.find(g=>g.kind==='pt')!.count,2);
  const nonnumeric={...work,raw:{...work.raw,jtr:'tidak jelas'},letterDateSources:[{...work.letterDateSources![0],value:'2026-02-30'}]};const invalid=validate(nonnumeric,{templates:[],duplicate:false,mode:'pt'});assert(invalid.some(i=>i.code==='V-09'&&i.field==='jtr'));assert(invalid.some(i=>i.code==='V-17'&&i.field==='startDate'));
  const bytes=legacyWorkWorkbook(),s=inspectBook(bytes).sheets.find(s=>s.name==='Sheet1 (2)')!;assert.equal(parseWorks(bytes,s.name,s.mapping,s.headerRow).parsed.length,346);
});

test('manual names are audited and the imported date stays locked across saves',async()=>{
  const work=records()[0];
  const saved=await ok('/records/'+work.id,'PATCH',{revision:work.revision,supplement:{makerName:'NAMA HASIL KOREKSI'},supplementReason:'Mengikuti berita acara yang telah diperiksa.'});
  assert.equal(saved.supplement.datePT,'2026-02-03');assert.equal(saved.supplement.dateSTOP,'2026-02-03');assert.equal(saved.supplementSources.datePT.value,'2026-02-03');
  assert.equal((await request('/records/'+work.id,'PATCH',{revision:saved.revision,supplement:{datePT:'2026-02-06'}})).res.status,400);
  assert.equal((await request('/records/'+work.id,'PATCH',{revision:work.revision,supplement:{makerName:'NAMA LAMA'}})).res.status,409);
  const audit=db.prepare("SELECT detail FROM audit WHERE action='record.updated' AND target=? ORDER BY rowid DESC LIMIT 2").all(work.id) as {detail:string}[];
  assert(audit.some(a=>JSON.parse(a.detail).supplementChanges.some((c:any)=>c.field==='makerName'&&c.before==='NAMA DARI ISIAN BERSAMA'&&c.after==='NAMA HASIL KOREKSI')));
  assert(audit.some(a=>JSON.parse(a.detail).supplementReason==='Mengikuti berita acara yang telah diperiksa.'));
  const legacy=records()[1];delete legacy.supplementSources;const {saveWork}=await import('../server/store.ts');saveWork(legacy);
  const edited=await ok('/records/'+legacy.id,'PATCH',{revision:legacy.revision,supplement:{makerName:'KOREKSI DATA LAMA'}});assert.equal(edited.supplementSources.makerName.value,'NAMA MANUAL');assert.equal(edited.supplementSources.makerName.kind,'existing');
  assert.equal((await request('/records/'+work.id,'PATCH',{revision:saved.revision,supplementSources:{datePT:{value:'PALSU'}}})).res.status,400);
});

test('ambiguous and blank dates show the Excel cells, while one mapped column feeds both letters',async()=>{
  const inspected=await upload(workbook(['WO','ULP','TANGGAL BA PT','TANGGAL BA STOP'],[
    ['WO-DATE-1','CIREBON KOTA','03/02/2026','05/02/2026'],
    ['WO-DATE-2','CIREBON KOTA','','06/02/2026'],
  ]));
  const sheet=inspected.sheets[0];
  assert.equal(sheet.mapping.startDate,undefined);
  assert.deepEqual(sheet.ambiguous.startDate,['C','D']);
  const payload={uploadId:inspected.id,sheet:sheet.name,headerRow:sheet.headerRow,mapping:sheet.mapping};
  const unresolved=await ok('/imports','POST',payload);
  const mapped=await ok('/imports','POST',{...payload,mapping:{...sheet.mapping,startDate:'C'}});
  const works=(await ok('/workspace')).records as WorkView[];
  const ambiguous=works.find(w=>w.batchId===unresolved.id&&w.sourceRow===2)!;
  const guidance=correctionGuidance(ambiguous,ambiguous.issues.find(i=>i.code==='V-17')!,'paket');
  assert.deepEqual(guidance.details.map(detail=>detail.label),['Excel: Pekerjaan, C2','Excel: Pekerjaan, D2']);
  const date=works.find(w=>w.batchId===mapped.id&&w.sourceRow===2)!;
  assert.deepEqual([date.supplement.datePT,date.supplement.dateSTOP],['2026-02-03','2026-02-03']);
  const blank=works.find(w=>w.batchId===mapped.id&&w.sourceRow===3)!;
  assert.equal(blank.supplement.datePT,'');
  assert(blank.issues.some(i=>i.code==='V-17'&&i.field==='startDate'));
  assert.equal(blank.letterDateSources?.[0].label,'Excel: Pekerjaan, C3');
});
