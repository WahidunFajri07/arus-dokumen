import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {cirebonTemplateWorkbook,legacyTemplateWorkbook} from './fixtures/workbooks.ts';
import {autoMapCirebonTemplate} from '../shared/template-autofill.ts';
import type {LetterLayout} from '../shared/templates.ts';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-master-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts'),{db,templates,profiles}=await import('../server/store.ts');
const {sampleExcel,sampleWord,sampleProfiles,sampleSnapshot}=await import('../server/master-samples.ts');
const {inspectMaster,excelLayout}=await import('../server/template-files.ts');
const {profileCandidates}=await import('../server/profile-files.ts');
const {templateProblems}=await import('../shared/templates.ts');
const {renderPDF}=await import('../server/pdf.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
async function request(url:string,method='GET',body?:any,session=cookie){const r=await fetch(base+url,{method,headers:{Cookie:session,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {r,data:await r.json() as any};}
async function ok(url:string,method='GET',body?:any){const r=await request(url,method,body);assert.equal(r.r.status,200,JSON.stringify(r.data));return r.data;}
async function upload(bytes:Buffer,name:string,session=cookie){const body=new FormData();body.append('file',new Blob([new Uint8Array(bytes)]),name);const r=await fetch(base+'/master-files/inspect',{method:'POST',headers:{Cookie:session,'X-Requested-With':'arus'},body});return {r,data:await r.json() as any};}
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('Excel and Word templates: private drafts, mapped dummy proof, activation, version protection and actual rendering',async()=>{
 const setup=await request('/auth/setup','POST',{name:'MASTER ADMIN UJI',email:'master@arus.test',password:'master-test-password'});cookie=setup.r.headers.get('set-cookie')!.split(';')[0];
 const original=inspectMaster(legacyTemplateWorkbook(),'contoh.xls');assert(original.sheets.some(s=>s.name==='BASTOP CAB'&&s.areas.length>=2));
 for(const [kind,bytes,name] of [['pt',sampleExcel('pt'),'template.xlsx'],['stop',await sampleWord('stop'),'template.docx']] as const){
  const uploaded=await upload(bytes,name);assert.equal(uploaded.r.status,200,JSON.stringify(uploaded.data));
  const layout=uploaded.data.layout||await ok('/master-files/layout','POST',{uploadId:uploaded.data.uploadId,sheet:uploaded.data.sheets[0].name,range:uploaded.data.sheets[0].range.includes(':')?uploaded.data.sheets[0].range:uploaded.data.sheets[0].range+':'+uploaded.data.sheets[0].range});
  assert.deepEqual(templateProblems(layout,kind),[]);
  const before=templates().find(t=>t.kind===kind)!,draft=await ok('/template-drafts','POST',{kind,title:'TEMPLATE DUMMY '+kind,layout});
  const pending=(await ok('/template-drafts')).find((d:any)=>d.id===draft.id);assert(pending.templateId);assert.equal(pending.publishedTemplateId,undefined);assert.equal(pending.sourceName,name);assert.equal(pending.format,kind==='pt'?'excel':'docx');
  const activate={draftId:draft.id,proofHash:draft.hash,baseVersion:draft.baseVersion,confirmed:true};
  assert.equal((await request(`/templates/${kind}/activate`,'POST',activate)).r.status,409);
  const proof=await fetch(base+`/template-drafts/${draft.id}/preview`,{headers:{Cookie:cookie}});assert.equal(proof.status,200);assert.equal(Buffer.from(await proof.arrayBuffer()).subarray(0,4).toString(),'%PDF');
  const saved=await ok(`/templates/${kind}/activate`,'POST',activate);assert.equal(saved.version,before.version+1);assert.equal(saved.layout.sourceName,name);assert.equal(saved.active,true);
  const published=(await ok('/template-drafts')).find((d:any)=>d.id===draft.id);assert.equal(published.publishedTemplateId,saved.id);assert.equal(published.templateId,saved.id);
  assert.equal((await request(`/templates/${kind}/activate`,'POST',activate)).r.status,409);
  const bytesPDF=await renderPDF(sampleSnapshot(saved),kind,true);const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const parsedTask=getDocument({data:new Uint8Array(bytesPDF),useSystemFonts:true}),parsed=await parsedTask.promise;assert.equal(parsed.numPages,1);const content=await(await parsed.getPage(1)).getTextContent(),text=content.items.map((c:any)=>c.str).join(' ');assert.match(text,/PELANGGAN DUMMY/);assert.match(text,/DUMMY-WO-001/);assert.doesNotMatch(text,/\{\{|DRAF|belum diisi/);await parsedTask.destroy();
  const invalid=structuredClone(layout);invalid.rows[0].cells[0].text='{{isian_tidak_ada}}';const bad=await ok('/template-drafts','POST',{kind,title:'TEMPLATE TIDAK VALID',layout:invalid});await fetch(base+`/template-drafts/${bad.id}/preview`,{headers:{Cookie:cookie}});assert.equal((await request(`/templates/${kind}/activate`,'POST',{draftId:bad.id,proofHash:bad.hash,baseVersion:bad.baseVersion,confirmed:true})).r.status,400);
 }
 await ok('/admin/users','POST',{name:'ADMIN TANPA REVIEW UJI',email:'admin-only@arus.test',password:'master-test-password',roles:['admin'],units:['*']});
 const other=await request('/auth/login','POST',{email:'admin-only@arus.test',password:'master-test-password'}),otherCookie=other.r.headers.get('set-cookie')!.split(';')[0],privateDraft=(await ok('/template-drafts'))[0];
 assert.equal((await request('/template-drafts/'+privateDraft.id,'GET',undefined,otherCookie)).r.status,404);
 assert.equal((await request('/templates/pt/activate','POST',{draftId:privateDraft.id,proofHash:'0'.repeat(64),baseVersion:1,confirmed:true},otherCookie)).r.status,403);
 const malformed=await upload(Buffer.from('NOT AN OFFICE DOCUMENT'),'bad.docx');assert.equal(malformed.r.status,400);
});
test('Cirebon workbook maps both letter forms before saving a draft',async()=>{
 const bytes=cirebonTemplateWorkbook(),name='formulir-berganti-nama.xlsx';
 const uploaded=await upload(bytes,name);
 assert.equal(uploaded.r.status,200);
 const sheet=uploaded.data.sheets.find((s:any)=>s.name==='Formulir');
 for(const [kind,vendor,signer] of [['pt','F30','J43'],['stop','F88','C105']] as const){
  const range=sheet.areas.find((a:any)=>a.kind===kind).range;
  const layout:LetterLayout=await ok('/master-files/layout','POST',{uploadId:uploaded.data.uploadId,sheet:sheet.name,range,kind});
  const cells=layout.rows.flatMap(row=>row.cells);
  assert.equal(layout.sourceName,name);
  assert.equal(layout.range,range);
  assert.equal(cells.find(c=>c.id===vendor)?.text,'{{pelaksana}}');
  assert.match(cells.find(c=>c.id===signer)?.text??'',/\{\{nama_/);
  assert.deepEqual(templateProblems(layout,kind),[]);
  const draft=await ok('/template-drafts','POST',{kind,title:'FORMULIR CIREBON '+kind,layout});
  assert.deepEqual(draft.problems,[]);
  const raw=excelLayout(bytes,name,sheet.name,range);
  const signature=raw.rows.flatMap(row=>row.cells).find(c=>c.id===signer)!;
  signature.text=kind==='pt'?'Pejabat {{nama_pembuat}}':'Pejabat {{nama_pihak_pertama}}';
  const recovered=autoMapCirebonTemplate(raw,kind)!;
  assert.equal(recovered.rows.flatMap(row=>row.cells).find(c=>c.id===signer)?.text,signature.text);
 }
 const padded:LetterLayout=await ok('/master-files/layout','POST',{uploadId:uploaded.data.uploadId,sheet:sheet.name,range:'A1:L55',kind:'pt'});
 assert.deepEqual(templateProblems(padded,'pt'),[]);
 assert.equal(padded.rows.at(-1)?.cells[0].id,'J44');
 const introduction=padded.rows.slice(13,15).map(row=>row.cells.map(cell=>[cell.id,cell.text]));
 assert.deepEqual(introduction,[
  [['A14','{{jabatan_pembuat}}'],['E14',':'],['F14','Pada {{perusahaan}} {{unit_induk}}']],
  [['F15','{{up3}} - ULP {{ulp}}']],
 ]);
 const workbook=XLSX.read(bytes,{type:'buffer'}),older=workbook.Sheets[sheet.name];
 XLSX.utils.sheet_add_aoa(older,[['TL .Teknik']],{origin:'J38'});
 delete older.J44;
 const oldBytes=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}) as Buffer;
 const oldLayout=autoMapCirebonTemplate(excelLayout(oldBytes,'formulir-lama.xlsx',sheet.name,'A1:L43'),'pt')!;
 assert.deepEqual(templateProblems(oldLayout,'pt'),[]);
 const oldCells=oldLayout.rows.flatMap(row=>row.cells);
 assert.equal(oldCells.find(cell=>cell.id==='J38')?.text,'{{jabatan_pembuat}}');
 assert(!oldCells.some(cell=>cell.id==='J44'));
 const both=excelLayout(bytes,name,sheet.name,'A1:M106');
 assert.equal(autoMapCirebonTemplate(both,'pt'),undefined);
});
test('profile extraction is a proposal, preserves masters, rejects ambiguous rows and skips hidden sheets',async()=>{
 const bytes=sampleProfiles(),before=JSON.stringify(profiles()),uploaded=await upload(bytes,'profiles.xlsx');assert.equal(uploaded.r.status,200);assert.equal(uploaded.data.profiles[0].fields.office,'KANTOR DUMMY');assert.equal(uploaded.data.profiles[0].officials,undefined);assert.equal(JSON.stringify(profiles()),before);
 const book=XLSX.read(bytes,{type:'buffer'}),rows=XLSX.utils.sheet_to_json<any[]>(book.Sheets.PROFIL,{header:1});rows.push(rows[1]);book.Sheets.PROFIL=XLSX.utils.aoa_to_sheet(rows);assert.throws(()=>profileCandidates(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),'duplicate.xlsx'),/berulang/);
 const hidden=XLSX.read(bytes,{type:'buffer'});hidden.Workbook={Sheets:[{name:'PROFIL',Hidden:1}]};assert.deepEqual(profileCandidates(XLSX.write(hidden,{type:'buffer',bookType:'xlsx'}),'hidden.xlsx')[0].fields,{});
 const legacy=XLSX.read(bytes,{type:'buffer'});
 XLSX.utils.sheet_add_aoa(legacy.Sheets.PROFIL,[['Berlaku sejak','Berlaku sampai'],['2026-02-07','2026-11-24']],{origin:'I1'});
 const candidate=profileCandidates(XLSX.write(legacy,{type:'buffer',bookType:'xlsx'}),'legacy.xlsx')[0];
 assert.equal(candidate.fields.validFrom,undefined);assert.equal(candidate.fields.validUntil,undefined);
 const word=profileCandidates(await sampleWord('pt',['Badan usaha: PT ORGANISASI DUMMY','UP3: UP3 DUMMY','ULP: CIREBON KOTA','Kantor: KANTOR DUMMY WORD','Kota: KOTA DUMMY']),'profile.docx');assert.equal(word[0].fields.office,'KANTOR DUMMY WORD');assert.equal(word[0].fields.company,'PT ORGANISASI DUMMY');assert.equal(word[0].ulp,'CIREBON KOTA');
 const p=profiles()[0],{id,version,...body}=p;assert.equal((await request('/profiles/'+id,'PUT',{...body,expectedVersion:version-1})).r.status,409);assert.equal(JSON.stringify(profiles()),before);
 assert.throws(()=>excelLayout(sampleExcel('pt'),'template.xlsx','BA PT','A1:Z999'),/maksimal/);
});
