import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {nextTask,issueGroup} from '../shared/workflow.ts';
import {validate} from '../shared/domain.ts';
import {workSampleWorkbook} from '../server/work-sample.ts';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-workflow-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts');
const {db,records}=await import('../server/store.ts');
const {completeFromCompanions}=await import('../server/companions.ts');
const {readBook}=await import('../server/importer.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
const source=workSampleWorkbook();
async function req(url:string,method='GET',body?:unknown){const response=await fetch(base+url,{method,headers:{Cookie:cookie,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {response,data:await response.json() as any};}
async function ok(url:string,method='GET',body?:unknown){const result=await req(url,method,body);assert.equal(result.response.status,200,JSON.stringify(result.data));return result.data;}
async function upload(includeCompanions:boolean){const form=new FormData();form.append('file',new Blob([new Uint8Array(source)]),'DUMMY.xlsx');const response=await fetch(base+'/imports/inspect',{method:'POST',headers:{Cookie:cookie,'X-Requested-With':'arus'},body:form});assert.equal(response.status,200);const inspected=await response.json() as any;assert.equal(inspected.companions.length,2);const main=inspected.sheets.find((s:any)=>s.name==='DATA DUMMY');return ok('/imports','POST',{uploadId:inspected.id,sheet:main.name,headerRow:main.headerRow,mapping:main.mapping,includeCompanions});}
after(async()=>{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('guided import reads workbook dates and companion data while leaving names and confirmations for review',async()=>{
  const setup=await req('/auth/setup','POST',{name:'WORKFLOW ADMIN UJI',email:'flow@arus.test',password:'workflow-test-password'});cookie=setup.response.headers.get('set-cookie')!.split(';')[0];
  const imported=await upload(true);assert.equal(imported.count,10);assert.equal(imported.completed,10);
  let ws=await ok('/workspace');
  for(const w of ws.records){assert.match(w.supplement.numberPT,/BA.PT/);assert.equal(w.supplement.party1Name,'');assert.match(w.supplement.spkFull,/DUMMY/);assert.equal(w.supplement.datePT.slice(0,7),'2026-02');assert.equal(w.supplement.datePT,w.supplement.dateSTOP);assert.equal(w.assetsConfirmed,false);assert(!w.assets.some((a:any)=>a.state==='unknown'));assert(!w.issues.some((i:any)=>i.code==='V-13'||i.field==='transformers'));assert(!w.issues.some((i:any)=>i.field==='party1Name'));assert(w.issues.some((i:any)=>i.field==='assets'));}
  const underground=ws.records.find((w:any)=>w.raw.wo==='DUMMY-WO-2026-007');assert.equal(underground.assets.find((a:any)=>a.type==='SKTM').quantity,.1);assert.equal(underground.assets.find((a:any)=>a.type==='SUTM').state,'na');
  assert(ws.profiles.every((p:any)=>!p.confirmed&&!p.officials?.length));assert(ws.templates.every((t:any)=>!t.active));
  const first=ws.records[0];assert.equal(nextTask(first).tab,'assets');assert.equal(issueGroup({code:'V-17',field:'startDate'} as any),'surat');
  assert.equal(first.supplementSources.datePT.kind,'excel');assert.equal(first.supplementSources.datePT.value,first.supplement.datePT);assert.match(first.supplementSources.datePT.label,/DATA DUMMY, O6/);
  assert.equal((await req(`/records/${first.id}/submit`,'POST',{mode:'paket',revision:first.revision})).response.status,400);
  const recordIds=ws.records.map((w:any)=>w.id);
  await ok('/records/bulk','POST',{ids:recordIds,revisions:Object.fromEntries(ws.records.map((w:any)=>[w.id,w.revision])),supplement:{},assetsConfirmed:true});
  ws=await ok('/workspace');assert(ws.records.every((w:any)=>w.assetsConfirmed));assert(ws.records.every((w:any)=>w.status==='error'));assert(ws.records.every((w:any)=>!w.approval));
  const plain=await upload(false);let work=records().find(w=>w.batchId===plain.id)!;assert.equal(work.supplement.numberPT,'');
  const kept=await ok(`/records/${work.id}`,'PATCH',{revision:work.revision,supplement:{makerName:'NAMA EDIT MANUAL UJI'}});work=records().find(w=>w.id===work.id)!;
  const plan=await ok(`/imports/${plain.id}/complete`,'POST',{apply:false});assert.equal(plan.count,10);
  await ok(`/records/${work.id}`,'PATCH',{revision:work.revision,supplement:{party1Name:'PIHAK EDIT MANUAL UJI'}});
  assert.equal((await req(`/imports/${plain.id}/complete`,'POST',{apply:true,planHash:plan.planHash})).response.status,409);
  const fresh=await ok(`/imports/${plain.id}/complete`,'POST',{apply:false});await ok(`/imports/${plain.id}/complete`,'POST',{apply:true,planHash:fresh.planHash});
  work=records().find(w=>w.id===work.id)!;assert.equal(work.supplement.makerName,'NAMA EDIT MANUAL UJI');assert.equal(work.supplement.party1Name,'PIHAK EDIT MANUAL UJI');assert.match(work.supplement.numberPT,/BA.PT/);assert(!work.assetsConfirmed);
  const again=await ok(`/imports/${plain.id}/complete`,'POST',{apply:false});assert.equal(again.count,0);
  const unknown=records().find(w=>w.batchId===plain.id)!;const badAssets=unknown.assets.map(a=>({...a,state:'unknown'}));
  const edited=await ok(`/records/${unknown.id}`,'PATCH',{revision:unknown.revision,assets:badAssets});
  assert.equal((await req('/records/bulk','POST',{ids:[unknown.id],revisions:{[unknown.id]:edited.revision},supplement:{},assetsConfirmed:true})).response.status,400);
});
test('companion matching rejects duplicate or hidden rows and keeps verified assets',()=>{
  const w=records()[0],book=readBook(source),main=w.raw.wo;
  const sheet=book.Sheets['DATA SURAT'];const row=XLSX.utils.sheet_to_json(sheet,{header:1,range:3})[0] as any[];XLSX.utils.sheet_add_aoa(sheet,[row],{origin:'A14'});
  const result=completeFromCompanions({...w,supplement:{...w.supplement,numberPT:''}},book);assert.equal(result.work.supplement.numberPT,'');assert(result.warnings.some(w=>w.includes('berulang')));
  const hidden=readBook(source);hidden.Workbook!.Sheets![hidden.SheetNames.indexOf('DATA SURAT')].Hidden=1;
  const hiddenResult=completeFromCompanions({...w,supplement:{...w.supplement,numberPT:''}},hidden);assert.equal(hiddenResult.work.supplement.numberPT,'');
  const verified={...w,assetsConfirmed:true,assets:w.assets.map(a=>a.type==='SUTR'?{...a,quantity:.777}:a)};
  assert.equal(completeFromCompanions(verified,readBook(source)).work.assets.find(a=>a.type==='SUTR')!.quantity,.777);
  assert.equal(completeFromCompanions(w,readBook(source),false).filled,0);
  const invalid={...w,supplement:{...w.supplement,numberPT:'#ERROR!'}};
  assert(validate(invalid,{templates:[],duplicate:false}).some(i=>i.code==='V-04'&&i.field==='numberPT'));
});
