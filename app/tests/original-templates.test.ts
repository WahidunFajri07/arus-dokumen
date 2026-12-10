import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-original-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts'),{db,templateOptions,templates}=await import('../server/store.ts');
const {templateSourceMark,templateProblems,templateOptionLabel}=await import('../shared/templates.ts');
const {renderPDF}=await import('../server/pdf.ts'),{sampleSnapshot}=await import('../server/master-samples.ts');
const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
async function request(url:string,method='GET',body?:unknown){return fetch(base+url,{method,headers:{Cookie:cookie,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(scratch,{recursive:true,force:true});});

test('two new ASLI built-ins preserve source blocks, render complete one-page forms and retain existing defaults',async()=>{
 // Built-ins retain the recorded source version even if the local workbook is replaced.
 const originalHash='658918a07c8b19252079e5907243658f1714bb28cdb2d840febc79c63fd01ff3';
 assert.deepEqual(templates().map(t=>[t.id,t.active]),[['default-pt',false],['default-stop',false]]);
 const originals=templateOptions().filter(t=>templateSourceMark(t)==='ASLI');assert.equal(originals.length,2);
 for(const t of originals){
  assert.equal(t.active,false);assert.equal(t.layout!.sourceHash,originalHash);assert.equal(t.layout!.sheet,'BASTOP CAB');assert.equal(t.layout!.range,t.kind==='pt'?'A1:L43':'A57:M106');assert.deepEqual(templateProblems(t.layout!,t.kind),[]);assert.match(templateOptionLabel(t),/^ASLI/);
  const raw=t.layout!.rows.flatMap(r=>r.cells.map(c=>c.text)).join(' ');assert.doesNotMatch(raw,/Bagusnawan|Zaenal|SUKABUMI|CIBADAK|#REF!|2025/);
  const snapshot=sampleSnapshot(t),pdfTask=getDocument({data:new Uint8Array(await renderPDF(snapshot,t.kind,true)),useSystemFonts:true}),pdf=await pdfTask.promise;assert.equal(pdf.numPages,1);
  const content=await(await pdf.getPage(1)).getTextContent(),text=content.items.map((i:any)=>i.str).join(' ');
  for(const literal of ['Kami yang bertanda tangan dibawah ini','PT PELAKSANA DUMMY','Gardu Cantol','Gardu tembok','0,125',t.kind==='pt'?snapshot.work.supplement.numberPT:snapshot.work.supplement.numberSTOP])assert(text.includes(literal),literal);
  assert.doesNotMatch(text,/\{\{|#REF!|belum diisi|belum diverifikasi|DUMMY-WO-001|template v\d+/);
  if(t.kind==='pt'){assert.match(text,/P H B T M/);assert.match(text,/LBS - BH \/ TP - BH/);assert.match(text,/BOX APP 3 FASA/);const signature=content.items.find((i:any)=>i.str.includes('PEMBUAT DUMMY')) as any;assert(signature.transform[4]>350);}
  else {assert.match(text,/pemamfaatannya secara rutin aktiva tersebut/);assert.match(text,/rangkap 4 \(empat\)/);const labels=content.items.filter((i:any)=>/^Yang (Menyerahkan|Menerima)$/.test(i.str)) as any[];assert.equal(labels.length,2);assert(labels[1].transform[4]-labels[0].transform[4]>180);}
  await pdfTask.destroy();
  const changed=structuredClone(t);changed.layout!.rows[4].cells[0].text+=' DISESUAIKAN';assert.equal(templateSourceMark(changed),undefined);
 }
 const pt=originals.find(t=>t.kind==='pt')!,snapshot=sampleSnapshot(pt),extra=snapshot.work.assets.find(a=>a.type==='SKTM')!;extra.state='present';extra.quantity=.25;
 const extendedTask=getDocument({data:new Uint8Array(await renderPDF(snapshot,'pt',true)),useSystemFonts:true}),extended=await extendedTask.promise;const extendedText=(await(await extended.getPage(1)).getTextContent()).items.map((i:any)=>i.str).join(' ');assert.match(extendedText,/SKTM : 0,250 KMS/);await extendedTask.destroy();
 snapshot.work.assets.find(a=>a.type==='SUTM')!.state='unknown';await renderPDF(snapshot,'pt',true); // Unused types do not need individual confirmation.
 snapshot.work.assets.find(a=>a.type==='SUTR')!.state='unknown';await assert.rejects(()=>renderPDF(snapshot,'pt',true),/V-15/);
});

test('built-in previews omit the draft watermark and technical footer',async()=>{
 for(const template of templateOptions()){
  const snapshot=sampleSnapshot(template);
  const pdfTask=getDocument({data:new Uint8Array(await renderPDF(snapshot,template.kind)),useSystemFonts:true}),pdf=await pdfTask.promise;
  try {
   assert.equal(pdf.numPages,1);
   const {items}=await(await pdf.getPage(1)).getTextContent();
   const text=items.flatMap(item=>'str' in item?[item.str]:[]).join(' ');
   assert.match(text,/BERITA\s+ACARA/i,template.id);
   assert.doesNotMatch(text,/\bDRAF\b|template v\d+|\bbaris 1\s*\|/,template.id);
  } finally {await pdfTask.destroy();}
 }
});

test('ASLI activation, editing round trip and deleted source templates survive restart without resetting choices',async()=>{
 const setup=await request('/auth/setup','POST',{name:'ADMIN ASLI UJI',email:'asli@arus.test',password:'asli-template-test-password'});assert.equal(setup.status,200);cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const pt=templateOptions().find(t=>t.id==='asli-bastop-cab-pt-v1')!;
 const draftResponse=await request('/template-drafts','POST',{kind:pt.kind,title:pt.title,layout:pt.layout,templateId:pt.id,expectedTemplateVersion:pt.version});assert.equal(draftResponse.status,200);const draft=await draftResponse.json() as any;
 const roundtrip=await(await request('/template-drafts/'+draft.id)).json() as any;assert.equal(templateSourceMark(roundtrip.template),'ASLI');
 const activatedResponse=await request('/template-library/'+pt.id+'/status','POST',{active:true,expectedVersion:pt.version,confirmed:true});assert.equal(activatedResponse.status,200);const active=await activatedResponse.json() as any;assert.equal(templateSourceMark(active),'ASLI');assert.equal(templates().find(t=>t.kind==='pt')!.id,pt.id);
 assert.equal((await request('/template-library/'+pt.id,'DELETE',{expectedVersion:active.version,confirmed:true})).status,200);
 execFileSync(process.execPath,['--input-type=module','-e',"const {templateOptions,db}=await import('./server/store.ts');const t=templateOptions().find(t=>t.id==='asli-bastop-cab-pt-v1');if(!t.deleted||t.active)process.exit(1);if(templateOptions().filter(t=>t.id.startsWith('asli-')).length!==2)process.exit(2);db.close();"],{cwd:process.cwd(),env:{...process.env,ARUS_DATA_DIR:scratch}});
 assert.equal((await request('/template-library/'+pt.id)).status,404);
});
