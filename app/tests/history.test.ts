import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {workSampleWorkbook} from '../server/work-sample.ts';
import {tmpdir} from 'node:os';
import path from 'node:path';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-history-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts');
const {db,id,now,records}=await import('../server/store.ts');
const {commitImport,inspectBook}=await import('../server/importer.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
async function request(url:string,method='GET',body?:unknown,session=cookie){const response=await fetch(base+url,{method,headers:{Cookie:session,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {response,data:await response.json() as any};}
async function ok(url:string,method='GET',body?:unknown,session=cookie){const result=await request(url,method,body,session);assert.equal(result.response.status,200,JSON.stringify(result.data));return result.data;}
after(async()=>{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('history deletion is personal, persistent, atomic, authorized and preserves documents and numbers',async()=>{
  const setup=await request('/auth/setup','POST',{name:'HISTORY ADMIN UJI',email:'history@arus.test',password:'history-test-password'});cookie=setup.response.headers.get('set-cookie')!.split(';')[0];const user=setup.data.user;
  const bytes=workSampleWorkbook(),inspected=inspectBook(bytes),sheet=inspected.sheets.find(s=>s.name==='DATA DUMMY')!;
  commitImport(user,bytes,'HISTORY DUMMY.xlsx',sheet.name,sheet.mapping,sheet.headerRow,true);
  const works=records();
  function fixture(work:typeof works[number],status:string,complete=0){
    const jobId=id();const job={id:jobId,owner:user.id,created:now(),status,mode:'paket',total:2,completed:complete,items:[{status:status==='succeeded'?'succeeded':status==='running'?'pending':'failed',snapshot:{work,profile:null,templates:[],mode:'paket'}}]};
    db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run(jobId,user.id,id(),status,job.created,JSON.stringify(job));return job;
  }
  const finished=fixture(works[0],'succeeded',2),active=fixture(works[1],'running'),failed=fixture(works[4],'failed');
  const reservationId=id();db.prepare('INSERT INTO reservations VALUES(?,?,?,?,?,?,?)').run(reservationId,'DUMMY','pt','HISTORY-UJI-001',works[0].id,works[0].revision,finished.id);
  const artifactId=id(),artifactPath=path.join(scratch,'artifacts',artifactId+'.pdf');writeFileSync(artifactPath,'%PDF-1.4\nDUMMY FILE FOR HISTORY STORAGE TEST');
  db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?,?)').run(artifactId,finished.id,works[0].id,'pt',artifactPath,'HISTORY-DUMMY.pdf','dummy-hash');
  await ok('/admin/users','POST',{name:'HISTORY VIEWER UJI',email:'viewer@arus.test',password:'history-test-password',roles:['operator'],units:['*']});
  const viewerLogin=await request('/auth/login','POST',{email:'viewer@arus.test',password:'history-test-password'}),viewerCookie=viewerLogin.response.headers.get('set-cookie')!.split(';')[0];
  await ok('/admin/users','POST',{name:'HISTORY SUMBER UJI',email:'sumber@arus.test',password:'history-test-password',roles:['operator'],units:['SUMBER']});
  const scopedLogin=await request('/auth/login','POST',{email:'sumber@arus.test',password:'history-test-password'}),scopedCookie=scopedLogin.response.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('/jobs/history-preview','POST',{ids:[finished.id]},'')).response.status,401);
  assert.equal((await request('/jobs/history-preview','POST',{ids:[finished.id]},scopedCookie)).response.status,404);
  assert.equal((await request('/jobs/history-preview','POST',{ids:[failed.id,finished.id]},scopedCookie)).response.status,404);
  const mixed=await ok('/jobs/history-preview','POST',{ids:[finished.id,active.id]});assert.equal(mixed.canDelete,false);assert.equal(mixed.runningCount,1);
  assert.equal((await request('/jobs/history','DELETE',{ids:[finished.id,active.id],planHash:mixed.planHash,confirmed:true})).response.status,409);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM job_history_hidden').get() as any).n,0);
  const plan=await ok('/jobs/history-preview','POST',{ids:[finished.id,finished.id]});assert.equal(plan.count,1);
  assert.equal((await request('/jobs/history','DELETE',{ids:[finished.id],planHash:plan.planHash})).response.status,400);
  assert.equal((await request('/jobs/history','DELETE',{ids:[finished.id],planHash:'0'.repeat(64),confirmed:true})).response.status,409);
  const deleted=await ok('/jobs/history','DELETE',{ids:[finished.id],planHash:plan.planHash,confirmed:true});assert.equal(deleted.count,1);
  let workspace=await ok('/workspace');assert(!workspace.jobs.some((j:any)=>j.id===finished.id));assert.equal(workspace.metrics.generatedPDFs,2);
  assert((await ok('/workspace','GET',undefined,viewerCookie)).jobs.some((j:any)=>j.id===finished.id));
  assert(db.prepare('SELECT id FROM jobs WHERE id=?').get(finished.id));assert(db.prepare('SELECT id FROM reservations WHERE id=?').get(reservationId));assert(existsSync(artifactPath));
  assert.equal((await fetch(base+'/files/'+artifactId,{headers:{Cookie:cookie}})).status,200);
  const recordPlan=await ok('/imports/delete-preview','POST',{type:'records',ids:[works[0].id]});assert.equal(recordPlan.canDelete,true);assert.equal(recordPlan.needsValidation,true);
  const again=await ok('/jobs/history','DELETE',{ids:[finished.id],planHash:plan.planHash,confirmed:true});assert.equal(again.count,0);
  const stale=await ok('/jobs/history-preview','POST',{ids:[failed.id]});failed.completed=1;db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(failed),failed.id);
  assert.equal((await request('/jobs/history','DELETE',{ids:[failed.id],planHash:stale.planHash,confirmed:true})).response.status,409);
  const login=await request('/auth/login','POST',{email:'history@arus.test',password:'history-test-password'});cookie=login.response.headers.get('set-cookie')!.split(';')[0];
  workspace=await ok('/workspace');assert(!workspace.jobs.some((j:any)=>j.id===finished.id));assert(workspace.jobs.some((j:any)=>j.id===active.id));
  assert((db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='history.deleted'").get() as any).n>=1);
});
