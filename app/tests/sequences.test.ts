import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {workSampleWorkbook} from '../server/work-sample.ts';
import {tmpdir} from 'node:os';
import path from 'node:path';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-sequences-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts'),{db,id,now,records,saveWork,profiles}=await import('../server/store.ts');
const {inspectBook,commitImport}=await import('../server/importer.ts');const {checkSequenceClaims}=await import('../server/sequences.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
async function request(url:string,method='GET',body?:any){const r=await fetch(base+url,{method,headers:{Cookie:cookie,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {r,data:await r.json() as any};}async function ok(url:string,method='GET',body?:any){const r=await request(url,method,body);assert.equal(r.r.status,200,JSON.stringify(r.data));return r.data;}
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('numbering continues by ULP, kind and year and frees numbers after deleting a process',async()=>{
 const setup=await request('/auth/setup','POST',{name:'SEQUENCE ADMIN UJI',email:'seq@arus.test',password:'sequence-test-password'});cookie=setup.r.headers.get('set-cookie')!.split(';')[0];const user=setup.data.user;
 const bytes=workSampleWorkbook(),sheet=inspectBook(bytes).sheets.find(s=>s.name==='DATA DUMMY')!;commitImport(user,bytes,'DUMMY.xlsx',sheet.name,sheet.mapping,sheet.headerRow,true);
 for(const p of profiles())db.prepare('UPDATE profiles SET data=? WHERE id=?').run(JSON.stringify({...p,confirmed:true,code:'CODE-'+p.ulp}),p.id);
 await ok('/admin/numbering','PUT',{pt:'{seq}.BA.PT/ULP-{code}/{month}/{year}',stop:'{seq}.BA.STOP/ULP-{code}/{month}/{year}',width:3,confirmed:true});
 const works=records();for(const w of works){w.supplement.datePT='2026-11-01';w.supplement.dateSTOP='2026-11-02';saveWork(w);}
 const old=structuredClone(works[0]);old.supplement.datePT='2026-02-01';old.supplement.numberPT='125.BA.PT/ULP-CIKO/II/2026';const jobId=id(),job={id:jobId,owner:user.id,created:now(),status:'succeeded',mode:'pt',total:1,completed:1,items:[{status:'succeeded',snapshot:{work:old,profile:profiles().find(p=>p.ulp===old.raw.ulp),templates:[],mode:'pt'}}]};db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run(jobId,user.id,id(),job.status,job.created,JSON.stringify(job));db.prepare('INSERT INTO reservations VALUES(?,?,?,?,?,?,?)').run(id(),'PLN-CIREBON','pt',old.supplement.numberPT,old.id,old.revision,jobId);
 const targets=[works[0],works.find(w=>w.id!==works[0].id&&w.raw.ulp===works[0].raw.ulp)!,works.find(w=>w.raw.ulp!==works[0].raw.ulp)!];
 const input={ids:targets.map(w=>w.id),mode:'paket',strategy:'continue',apply:false};const plan=await ok('/records/number-plan','POST',input);assert.match(plan.items[0].numberPT,/^126\./);assert.match(plan.items[1].numberPT,/^127\./);assert.match(plan.items[2].numberPT,/^001\./);assert.match(plan.items[0].numberSTOP,/^001\./);
 const manual=await request('/records/number-plan','POST',{...input,strategy:'manual',startPT:125,startSTOP:1});assert.equal(manual.r.status,409);
 await ok('/records/number-plan','POST',{...input,apply:true,planHash:plan.hash});assert.equal(records()[0].numbering?.pt?.sequence,126);
 const collision=structuredClone(works[0]);collision.supplement.numberPT='125.BA.PT/ULP-CIKO/XI/2026';assert.throws(()=>checkSequenceClaims([collision],['pt']),/sudah digunakan/);
 const removal=await ok('/jobs/history-preview','POST',{ids:[jobId]});await ok('/jobs/history','DELETE',{ids:[jobId],planHash:removal.planHash,confirmed:true});
 assert.doesNotThrow(()=>checkSequenceClaims([collision],['pt']));
 assert.match((await ok('/records/number-plan','POST',input)).items[0].numberPT,/^001\./);
 const nextYear=works[0];nextYear.supplement.datePT='2027-01-02';saveWork(nextYear);const yearPlan=await ok('/records/number-plan','POST',{ids:[nextYear.id],mode:'pt',strategy:'continue',apply:false});assert.match(yearPlan.items[0].numberPT,/^001\./);
});
