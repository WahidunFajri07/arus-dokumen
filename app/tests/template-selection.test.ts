import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {workSampleWorkbook} from '../server/work-sample.ts';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import * as XLSX from 'xlsx';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-template-selection-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts'),{db,records,saveTemplate}=await import('../server/store.ts');
const {sampleExcel,sampleProfiles}=await import('../server/master-samples.ts');
const {inspectBook,commitImport}=await import('../server/importer.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
async function request(url:string,method='GET',body?:any,session=cookie){const r=await fetch(base+url,{method,headers:{Cookie:session,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {r,data:await r.json() as any};}
async function ok(url:string,method='GET',body?:any){const r=await request(url,method,body);assert.equal(r.r.status,200,JSON.stringify(r.data));return r.data;}
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('active variants supply profile proposals and persisted process selections; disabled variants cannot publish',async()=>{
 const setup=await request('/auth/setup','POST',{name:'TEMPLATE SELECTION UJI',email:'selection@arus.test',password:'template-selection-password'});cookie=setup.r.headers.get('set-cookie')!.split(';')[0];const user=setup.data.user;
 async function create(label:string){const b=XLSX.read(sampleExcel('pt'),{type:'buffer'}),p=XLSX.read(sampleProfiles(),{type:'buffer'});b.Sheets['BA PT'].A1.v='{{perusahaan}} / TEMPLATE '+label;delete b.Sheets['BA PT'].A1.w;p.Sheets.PROFIL.E2.v='KANTOR DUMMY '+label;delete p.Sheets.PROFIL.E2.w;XLSX.utils.book_append_sheet(b,p.Sheets.PROFIL,'PROFIL');const bytes=XLSX.write(b,{type:'buffer',bookType:'xlsx'}),body=new FormData();body.append('file',new Blob([new Uint8Array(bytes)]),`TEMPLATE-${label}.xlsx`);const uploaded=await fetch(base+'/master-files/inspect',{method:'POST',headers:{Cookie:cookie,'X-Requested-With':'arus'},body});assert.equal(uploaded.status,200);const info=await uploaded.json() as any,layout=await ok('/master-files/layout','POST',{uploadId:info.uploadId,sheet:'BA PT',range:info.sheets[0].range});const draft=await ok('/template-drafts','POST',{kind:'pt',title:'TEMPLATE PROSES DUMMY '+label,layout});await fetch(base+`/template-drafts/${draft.id}/preview`,{headers:{Cookie:cookie}});return ok('/templates/pt/activate','POST',{draftId:draft.id,proofHash:draft.hash,baseVersion:draft.baseVersion,confirmed:true});}
 const profileBefore=JSON.stringify((await ok('/workspace')).profiles),a=await create('A'),b=await create('B');assert.notEqual(a.id,b.id);let ws=await ok('/workspace');assert(ws.templateOptions.find((t:any)=>t.id===a.id).active);assert(ws.templateOptions.find((t:any)=>t.id===b.id).active);assert.equal(JSON.stringify(ws.profiles),profileBefore);assert.equal(ws.templateOptions.find((t:any)=>t.id===b.id).profileSuggestions[0].fields.office,'KANTOR DUMMY B');
 const legacy={...a};delete legacy.profileSuggestions;saveTemplate(legacy,true);ws=await ok('/workspace');assert.equal(ws.templateOptions.find((t:any)=>t.id===a.id).profileSuggestions[0].fields.office,'KANTOR DUMMY A');
 const bytes=workSampleWorkbook(),sheet=inspectBook(bytes).sheets.find(s=>s.name==='DATA DUMMY')!;commitImport(user,bytes,'DUMMY.xlsx',sheet.name,sheet.mapping,sheet.headerRow,true);let work=records()[0];
 const profile=ws.profiles.find((p:any)=>p.ulp===work.raw.ulp),{id:profileId,version,...profileBody}=profile,s=work.supplement;
 const sourceProfile={...profileBody,office:'KANTOR DUMMY A',city:'KOTA DUMMY',code:'DUMMY',validFrom:'2026-01-01',validUntil:'2026-12-31',confirmed:true,unitsConfirmed:true,officials:[{role:'maker',name:s.makerName,title:s.makerTitle,validFrom:'2026-01-01',validUntil:'2026-12-31'}],pendingTemplateSource:{id:a.id,version:a.version}};
 await ok('/profiles/'+profileId,'PUT',sourceProfile);work=records()[0];await ok('/records/'+work.id,'PATCH',{revision:work.revision,assets:work.assets,assetsConfirmed:true});work=records()[0];
 const other=records()[1],revisions=Object.fromEntries([work,other].map(w=>[w.id,w.revision]));assert.equal((await request('/records/templates','POST',{ids:[work.id,other.id],mode:'pt',selection:{pt:b.id},revisions:{...revisions,[other.id]:other.revision-1}})).r.status,409);assert.equal(records()[0].revision,work.revision);
 assert.deepEqual(await ok('/records/templates','POST',{ids:[work.id],mode:'pt',selection:{pt:a.id},revisions}),{count:0});
 assert.equal(records()[0].revision,work.revision);
 await ok('/records/templates','POST',{ids:[work.id],mode:'pt',selection:{pt:b.id},revisions:{[work.id]:work.revision}});work=records()[0];assert.equal(work.templateSelection?.pt,b.id);
 const pdf=await fetch(base+`/records/${work.id}/preview?kind=pt`,{headers:{Cookie:cookie}});assert.equal(pdf.status,200);const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const parsed=await getDocument({data:new Uint8Array(await pdf.arrayBuffer()),useSystemFonts:true}).promise;const text=(await(await parsed.getPage(1)).getTextContent()).items.map((c:any)=>c.str).join(' ');assert.match(text,/TEMPLATE B/);assert.match(text,/KANTOR DUMMY A/);await parsed.destroy();
 await ok(`/records/${work.id}/submit`,'POST',{mode:'pt',revision:work.revision});await ok(`/records/${work.id}/approve`,'POST',{mode:'pt',revision:work.revision});
 const approved=records().find(w=>w.id===work.id)!;
 assert(approved.approval);
 assert.deepEqual(await ok('/records/templates','POST',{ids:[work.id,other.id],mode:'pt',selection:{pt:b.id},revisions:{...revisions,[work.id]:work.revision}}),{count:1});
 assert.deepEqual(records().find(w=>w.id===work.id),approved);
 assert.equal(records().find(w=>w.id===other.id)!.templateSelection?.pt,b.id);
 const queued=await ok('/jobs','POST',{ids:[work.id],mode:'pt'});let job;for(let i=0;i<40;i++){job=await ok('/jobs/'+queued.id);if(job.status==='succeeded')break;await new Promise(r=>setTimeout(r,50));}assert.equal(job.status,'succeeded');assert.equal(job.items[0].snapshot.templates.find((t:any)=>t.kind==='pt').id,b.id);
 const disabled=await ok(`/template-library/${b.id}/status`,'POST',{active:false,expectedVersion:b.version,confirmed:true});ws=await ok('/workspace?mode=pt');assert(!ws.templateOptions.find((t:any)=>t.id===b.id).active);assert.equal(ws.templates.find((t:any)=>t.kind==='pt').id,a.id);assert(ws.records.find((w:any)=>w.id===work.id).issues.some((i:any)=>i.code==='V-15'));assert.equal(ws.profiles.find((p:any)=>p.id===profileId).office,'KANTOR DUMMY A');
 assert.equal((await request('/profiles/'+profileId,'PUT',{...sourceProfile,pendingTemplateSource:{id:b.id,version:b.version}})).r.status,409);
 assert.equal((await request('/records/templates','POST',{ids:[work.id],mode:'pt',selection:{pt:b.id},revisions:{[work.id]:records()[0].revision}})).r.status,409);
 const old=await ok('/jobs/'+job.id);assert.equal(old.items[0].snapshot.templates.find((t:any)=>t.kind==='pt').version,b.version);assert.equal((await fetch(base+'/jobs/'+job.id+'/download',{headers:{Cookie:cookie}})).status,200);
 assert.equal((await request(`/template-library/${b.id}/status`,'POST',{active:true,expectedVersion:b.version,confirmed:true})).r.status,409);
 const enabled=await ok(`/template-library/${b.id}/status`,'POST',{active:true,expectedVersion:disabled.version,confirmed:true});assert.equal(enabled.active,true);assert((await ok('/workspace')).templateOptions.filter((t:any)=>t.kind==='pt'&&t.active).length>=2);
 await ok('/admin/users','POST',{name:'OPERATOR CILIMUS UJI',email:'scope@arus.test',password:'template-selection-password',roles:['operator'],units:['CILIMUS']});const login=await request('/auth/login','POST',{email:'scope@arus.test',password:'template-selection-password'}),scoped=login.r.headers.get('set-cookie')!.split(';')[0];const view=await request('/workspace','GET',undefined,scoped);assert(view.data.templateOptions.every((t:any)=>t.profileSuggestions?.every((p:any)=>!p.ulp||p.ulp==='CILIMUS')??true));assert.equal((await request(`/template-library/${b.id}/status`,'POST',{active:false,expectedVersion:enabled.version,confirmed:true},scoped)).r.status,403);assert.equal((await request('/records/templates','POST',{ids:[work.id],mode:'pt',selection:{pt:a.id},revisions:{[work.id]:records()[0].revision}},scoped)).r.status,404);
 // Deleting a working draft must keep the separately activated variant; deleting that variant must remove it everywhere.
 const copy=await ok('/template-drafts','POST',{kind:'pt',title:'DRAF SALINAN TEMPLATE B',layout:b.layout,templateId:b.id,expectedTemplateVersion:enabled.version});
 await ok('/template-drafts/'+copy.id,'DELETE',{expectedHash:copy.hash,confirmed:true});assert((await ok('/workspace')).templateOptions.some((t:any)=>t.id===b.id&&t.active));
 await ok('/template-library/'+b.id,'DELETE',{expectedVersion:enabled.version,confirmed:true});
 ws=await ok('/workspace?mode=pt');assert(!ws.templateOptions.some((t:any)=>t.id===b.id));assert(!(await ok('/template-library')).some((t:any)=>t.id===b.id));assert.equal(ws.templates.find((t:any)=>t.kind==='pt').id,a.id);assert.equal((await request('/template-library/'+b.id)).r.status,404);assert(ws.records.find((w:any)=>w.id===work.id).issues.some((i:any)=>i.code==='V-15'));
 execFileSync(process.execPath,['--input-type=module','-e',"const {templateOptions,db}=await import('./server/store.ts');if(templateOptions().some(t=>t.id===process.argv[1]&&!t.deleted))process.exit(1);db.close();",b.id],{cwd:process.cwd(),env:{...process.env,ARUS_DATA_DIR:scratch}});
 assert.equal((await fetch(base+'/jobs/'+job.id+'/download',{headers:{Cookie:cookie}})).status,200);
});
