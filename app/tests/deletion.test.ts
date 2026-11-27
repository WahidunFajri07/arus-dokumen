import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {SOURCE_FIELDS} from '../shared/domain.ts';

const scratch=mkdtempSync(path.join(tmpdir(),'arus-delete-'));
process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts');
const {db,id,now,records}=await import('../server/store.ts');
const server=app.listen(0,'127.0.0.1');
await new Promise<void>(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${(server.address() as any).port}/api`;
let adminCookie='';
async function request(url:string,method='GET',body?:unknown,cookie=adminCookie){
  const response=await fetch(base+url,{method,headers:{'X-Requested-With':'arus',Cookie:cookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:await response.json() as any,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function ok(url:string,method='GET',body?:unknown,cookie=adminCookie){const result=await request(url,method,body,cookie);assert.equal(result.status,200,JSON.stringify(result.data));return result.data;}
async function importFixture(label:string,count=10,cookie=adminCookie,ulp='CIREBON KOTA') {
  const workbook=XLSX.utils.book_new();
  const rows=[SOURCE_FIELDS.map(([,header])=>header),...Array.from({length:count},(_,i)=>[i+1,ulp,`PELANGGAN DUMMY ${label} ${i+1}`,0.1,0,0,0,0,0,'SUTR',`DUMMY-${label}-${i+1}`,900001,'PENGAWAS DUMMY','VENDOR DUMMY','2026-02-01','2026-02-05','PENARIKAN SUTR DUMMY','SELESAI DAN NYALA'])];
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(rows),'DATA DUMMY');
  const form=new FormData();form.set('file',new Blob([XLSX.write(workbook,{type:'buffer',bookType:'xlsx'})]),label+'.xlsx');
  const inspected=await fetch(base+'/imports/inspect',{method:'POST',headers:{'X-Requested-With':'arus',Cookie:cookie},body:form});
  assert.equal(inspected.status,200);const details=await inspected.json() as any;const sheet=details.sheets[0];
  return ok('/imports','POST',{uploadId:details.id,sheet:sheet.name,mapping:sheet.mapping,headerRow:sheet.headerRow},cookie);
}
after(async()=>{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();rmSync(scratch,{recursive:true,force:true});});

test('deletion validates ownership and scope, and lets admins remove locked imports while preserving archives',async()=>{
  const setup=await request('/auth/setup','POST',{name:'ADMIN DELETE UJI',email:'delete-admin@arus.test',password:'delete-test-password'});assert.equal(setup.status,200);adminCookie=setup.cookie!;
  assert.equal((await request('/records','DELETE',{ids:[],planHash:'0'.repeat(64),confirmed:true},'')).status,401);
  const batch=await importFixture('A');let works=records().filter(w=>w.batchId===batch.id);assert.equal(works.length,10);
  const original=works[0],target={type:'records',ids:[original.id]};
  const preview=await ok('/imports/delete-preview','POST',target);assert.equal(preview.count,1);assert.equal(preview.canDelete,true);
  assert.equal((await request('/records','DELETE',{ids:target.ids,planHash:preview.planHash})).status,400);
  assert.equal(records().length,10);
  await ok('/records/'+original.id,'PATCH',{revision:original.revision,supplement:{makerName:'PEMBUAT DUMMY DIUBAH'}});
  assert.equal((await request('/records','DELETE',{ids:target.ids,planHash:preview.planHash,confirmed:true})).status,409);
  assert.equal(records().length,10);
  const fresh=await ok('/imports/delete-preview','POST',target);
  const deleted=await ok('/records','DELETE',{ids:target.ids,planHash:fresh.planHash,confirmed:true});assert.equal(deleted.count,1);assert.equal(records().length,9);
  assert(db.prepare('SELECT id FROM batches WHERE id=?').get(batch.id));
  const bulkIds=records().filter(w=>w.batchId===batch.id).slice(0,2).map(w=>w.id);
  const bulk=await ok('/imports/delete-preview','POST',{type:'records',ids:[...bulkIds,bulkIds[0]]});assert.equal(bulk.count,2);
  await ok('/records','DELETE',{ids:bulkIds,planHash:bulk.planHash,confirmed:true});assert.equal(records().length,7);
  const all=await ok('/imports/delete-preview','POST',{type:'batch',batchId:batch.id});assert.equal(all.count,7);
  const cleaned=await ok('/imports/'+batch.id,'DELETE',{planHash:all.planHash,confirmed:true});assert.deepEqual(cleaned.deletedBatchIds,[batch.id]);assert.equal(records().length,0);
  assert.equal(db.prepare('SELECT id FROM batches WHERE id=?').get(batch.id),undefined);
  assert.equal((await ok('/workspace')).batches.length,0);
  assert((db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action IN ('records.deleted','import.deleted')").get() as any).n>=3);
  const repeated=await importFixture('A');assert.equal(repeated.count,10);assert.equal(repeated.repeated,false);
  const repeatedPlan=await ok('/imports/delete-preview','POST',{type:'batch',batchId:repeated.id});
  await ok('/imports/'+repeated.id,'DELETE',{planHash:repeatedPlan.planHash,confirmed:true});
  const again=await importFixture('LAST',1);assert.equal(again.count,1);
  const last=records()[0],lastPreview=await ok('/imports/delete-preview','POST',{type:'records',ids:[last.id]});
  const removedLast=await ok('/records','DELETE',{ids:[last.id],planHash:lastPreview.planHash,confirmed:true});assert.deepEqual(removedLast.deletedBatchIds,[again.id]);

  await ok('/admin/users','POST',{name:'OPERATOR UJI',email:'delete-operator@arus.test',password:'delete-test-password',roles:['operator'],units:['CIREBON KOTA']});
  const operator=(await request('/auth/login','POST',{email:'delete-operator@arus.test',password:'delete-test-password'})).cookie!;
  const adminBatch=await importFixture('ADMIN',2);
  assert.equal((await request('/imports/delete-preview','POST',{type:'batch',batchId:adminBatch.id},operator)).status,403);
  const ownBatch=await importFixture('OWN',2,operator);
  const ownPlan=await ok('/imports/delete-preview','POST',{type:'batch',batchId:ownBatch.id},operator);
  await ok('/imports/'+ownBatch.id,'DELETE',{planHash:ownPlan.planHash,confirmed:true},operator);
  await ok('/admin/users','POST',{name:'PEMERIKSA UJI',email:'delete-reviewer@arus.test',password:'delete-test-password',roles:['reviewer'],units:['*']});
  const reviewer=(await request('/auth/login','POST',{email:'delete-reviewer@arus.test',password:'delete-test-password'})).cookie!;
  assert.equal((await request('/imports/delete-preview','POST',{type:'batch',batchId:adminBatch.id},reviewer)).status,403);

  works=records().filter(w=>w.batchId===adminBatch.id);const lockId=id();
  db.prepare('INSERT INTO reservations VALUES(?,?,?,?,?,?,?)').run(lockId,'DUMMY','pt','DUMMY-LOCKED',works[0].id,works[0].revision,'DUMMY-JOB');
  const locked=await ok('/imports/delete-preview','POST',{type:'batch',batchId:adminBatch.id});assert.equal(locked.canDelete,true);assert.equal(locked.linkedCount,1);assert.equal(locked.needsValidation,true);
  assert.equal((await request('/imports/'+adminBatch.id,'DELETE',{planHash:locked.planHash,confirmed:true})).status,400);
  assert.equal(records().filter(w=>w.batchId===adminBatch.id).length,2);assert(db.prepare('SELECT id FROM reservations WHERE id=?').get(lockId));
  const mixed=await ok('/imports/delete-preview','POST',{type:'records',ids:works.map(w=>w.id)});assert.equal(mixed.canDelete,true);
  assert.equal((await request('/records','DELETE',{ids:works.map(w=>w.id),planHash:mixed.planHash,confirmed:true,reason:'Bersihkan data',confirmation:'salah'})).status,400);
  assert.equal(records().filter(w=>w.batchId===adminBatch.id).length,2);
  const otherUnit=await importFixture('OTHER',1,adminCookie,'SUMBER');
  assert.equal((await request('/imports/delete-preview','POST',{type:'batch',batchId:otherUnit.id},operator)).status,403);
  const beforeJob=await ok('/imports/delete-preview','POST',{type:'records',ids:[works[1].id]});
  const jobId=id(),job={id:jobId,owner:setup.data.user.id,status:'queued',mode:'paket',items:[{status:'failed',snapshot:{work:works[1]}}]};
  db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run(jobId,job.owner,id(),job.status,now(),JSON.stringify(job));
  assert.equal((await request('/records','DELETE',{ids:[works[1].id],planHash:beforeJob.planHash,confirmed:true})).status,409);
  assert.equal(records().filter(w=>w.batchId===adminBatch.id).length,2);

  const ownLocked=await importFixture('OWN-LOCKED',1,operator);
  const owned=records().find(w=>w.batchId===ownLocked.id)!;
  db.prepare('INSERT INTO reservations VALUES(?,?,?,?,?,?,?)').run(id(),'DUMMY','pt','DUMMY-OWN-LOCKED',owned.id,owned.revision,jobId);
  const opPlan=await ok('/imports/delete-preview','POST',{type:'batch',batchId:ownLocked.id},operator);
  const confirmation={confirmed:true,reason:'Menghapus batch lama',confirmation:'HAPUS'};
  assert.equal(opPlan.canDelete,false);
  assert.equal((await request('/imports/'+ownLocked.id,'DELETE',{...confirmation,planHash:opPlan.planHash},operator)).status,409);
  assert.equal((await request('/imports/delete-preview','POST',{type:'all'},operator)).status,403);
  assert.equal((await request('/imports','DELETE',{...confirmation,planHash:opPlan.planHash},operator)).status,403);
  const queuedPlan=await ok('/imports/delete-preview','POST',{type:'all'});
  assert.equal(queuedPlan.canDelete,false);assert.equal(queuedPlan.blockedCount,1);
  assert.equal((await request('/imports','DELETE',{...confirmation,planHash:queuedPlan.planHash})).status,409);

  job.status='failed';db.prepare('UPDATE jobs SET status=?,data=? WHERE id=?').run(job.status,JSON.stringify(job),jobId);
  const artifactId=id(),artifactPath=path.join(scratch,'artifacts',artifactId+'.pdf'),file='%PDF-1.4\nArsip uji';
  writeFileSync(artifactPath,file);
  db.prepare('INSERT INTO artifacts(id,job_id,record_id,kind,path,name,hash) VALUES(?,?,?,?,?,?,?)').run(artifactId,jobId,works[1].id,'pt',artifactPath,'arsip.pdf','hash');
  assert.equal((await ok('/jobs/'+jobId)).canRetry,true);
  assert.equal((await request('/imports','DELETE',{...confirmation,planHash:queuedPlan.planHash})).status,409);

  const batchPlan=await ok('/imports/delete-preview','POST',{type:'batch',batchId:adminBatch.id});
  assert.equal(batchPlan.canDelete,true);assert.equal(batchPlan.linkedCount,2);
  assert.equal((await ok('/imports/'+adminBatch.id,'DELETE',{...confirmation,planHash:batchPlan.planHash})).count,2);
  assert.equal((await ok('/jobs/'+jobId)).canRetry,false);
  assert.equal((await request('/jobs/'+jobId+'/retry','POST',{})).status,409);
  const archived=await fetch(base+'/files/'+artifactId,{headers:{Cookie:adminCookie}});
  assert.equal(archived.status,200);assert.equal(await archived.text(),file);
  const legacyWork={...works[1],supplement:{...works[1].supplement,datePT:'2026-02-01',numberPT:'001.BA-PT-UJI'}};
  const legacyArchive={...job,created:now(),status:'succeeded',items:[{status:'succeeded',snapshot:{work:legacyWork}}]};
  db.prepare('UPDATE jobs SET status=?,data=? WHERE id=?').run(legacyArchive.status,JSON.stringify(legacyArchive),jobId);
  const archive=await fetch(base+'/jobs/'+jobId+'/download?layout=monthly',{headers:{Cookie:adminCookie}});
  assert.equal(archive.status,200);
  assert.match(archive.headers.get('content-disposition')??'',/BA_ADMIN_2026\.zip/);
  const entries=XLSX.CFB.read(Buffer.from(await archive.arrayBuffer()),{type:'buffer'}).FullPaths as string[];
  assert(entries.some(name=>name.includes('/Februari-2026/PDF/Pemasukan Tegangan/1.')&&name.endsWith('.pdf')));
  assert(db.prepare('SELECT id FROM reservations WHERE id=?').get(lockId));

  await ok('/admin/users','POST',{name:'ADMIN ULP UJI',email:'delete-scope@arus.test',password:'delete-test-password',roles:['admin'],units:['CIREBON KOTA']});
  const scoped=(await request('/auth/login','POST',{email:'delete-scope@arus.test',password:'delete-test-password'})).cookie!;
  assert.equal((await request('/imports/delete-preview','POST',{type:'batch',batchId:otherUnit.id},scoped)).status,403);
  const scopePlan=await ok('/imports/delete-preview','POST',{type:'all'},scoped);
  assert.equal(scopePlan.count,1);assert.equal(scopePlan.linkedCount,1);
  assert.equal((await request('/imports','DELETE',{...confirmation,planHash:scopePlan.planHash})).status,409);
  const added=await importFixture('ADDED',1);
  assert.equal((await request('/imports','DELETE',{...confirmation,planHash:scopePlan.planHash},scoped)).status,409);
  const freshScope=await ok('/imports/delete-preview','POST',{type:'all'},scoped);
  assert.equal(freshScope.count,2);
  const removed=await ok('/imports','DELETE',{...confirmation,planHash:freshScope.planHash},scoped);
  assert.equal(removed.count,2);assert.deepEqual(removed.deletedBatchIds.sort(),[ownLocked.id,added.id].sort());
  assert.deepEqual(records().map(w=>w.batchId),[otherUnit.id]);
  const allPlan=await ok('/imports/delete-preview','POST',{type:'all'});
  assert.equal((await ok('/imports','DELETE',{...confirmation,planHash:allPlan.planHash})).count,1);
  assert.equal(records().length,0);
  assert.equal((await ok('/workspace')).batches.length,0);
  const latestAudit=db.prepare("SELECT detail FROM audit WHERE action='import.deleted' AND target='all' ORDER BY rowid DESC LIMIT 1").get() as {detail:string};
  assert.equal(JSON.parse(latestAudit.detail).reason,confirmation.reason);
});
