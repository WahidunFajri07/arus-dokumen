import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,utimesSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import path from 'node:path';
import * as XLSX from 'xlsx';
import type {WorkView} from '../shared/domain.ts';
import {romanMonth} from '../shared/domain.ts';
import {legacyWorkWorkbook} from './fixtures/workbooks.ts';
import {createGateway} from '../server/gateway.ts';
import {clientIpHeader,gatewayTokenHeader} from '../server/proxy-client.ts';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-api-'));
process.env.ARUS_DATA_DIR=scratch;
process.env.ARUS_SAMPLE_ENABLED='1';
const samplePath=path.join(scratch,'workbook-uji.xlsx');
const sample=XLSX.read(legacyWorkWorkbook(),{type:'buffer'});
XLSX.utils.sheet_add_aoa(sample.Sheets['Sheet1 (2)'],[['2026-02-02']],{origin:'O11'});
XLSX.utils.sheet_add_aoa(sample.Sheets['Sheet1 (2)'],[['2026-03-02']],{origin:'O16'});
writeFileSync(samplePath,XLSX.write(sample,{type:'buffer',bookType:'xlsx'}));
process.env.ARUS_SAMPLE_FILE=samplePath;
const {app}=await import('../server/api.ts');
const {db}=await import('../server/store.ts');
const server=app.listen(0,'127.0.0.1');
await new Promise<void>(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${(server.address() as any).port}/api`;
let cookie='';
async function request(url:string,method='GET',body?:unknown,session=cookie) {
  const res=await fetch(base+url,{method,headers:{'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{}),...(session?{Cookie:session}:{})},body:body?JSON.stringify(body):undefined});
  const payload=await res.json() as any;
  return {res,payload};
}
async function ok(url:string,method='GET',body?:unknown) {const result=await request(url,method,body);assert.equal(result.res.status,200,JSON.stringify(result.payload));return result.payload;}
async function waitForJob(id:string) {
  let job;
  for(let attempt=0;attempt<60;attempt++){
    job=await ok('/jobs/'+id);
    if(!['queued','running'].includes(job.status))break;
    await new Promise(r=>setTimeout(r,100));
  }
  return job;
}
after(async()=>{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();rmSync(scratch,{recursive:true,force:true});});
test('full API lifecycle: auth, workbook import, master, approvals, PDFs, ZIP, idempotency, scope, invalidation',async()=> {
  assert.equal((await request('/workspace')).res.status,401);
  const setup=await request('/auth/setup','POST',{name:'ADMIN UJI',email:'admin@arus.test',password:'test-password-long'});
  assert.equal(setup.res.status,200);cookie=setup.res.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('/auth/setup','POST',{name:'SECOND ADMIN',email:'second@arus.test',password:'test-password-long'})).res.status,409);
  assert.equal((await fetch(base+'/imports/sample',{method:'POST',headers:{Cookie:cookie}})).status,403);
  process.env.ARUS_SAMPLE_ENABLED='0';
  assert.equal((await ok('/workspace')).sampleAvailable,false);
  assert.equal((await request('/imports/sample','POST',{})).res.status,404);
  process.env.ARUS_SAMPLE_ENABLED='1';
  process.env.ARUS_SAMPLE_FILE=path.join(scratch,'file-tidak-ada.xlsx');
  assert.equal((await ok('/workspace')).sampleAvailable,false);
  assert.equal((await request('/imports/sample','POST',{})).res.status,404);
  process.env.ARUS_SAMPLE_FILE=samplePath;
  assert.equal((await ok('/workspace')).sampleAvailable,true);
  const imported=await ok('/imports/sample','POST',{});assert.equal(imported.count,346);
  let ws=await ok('/workspace');
  assert.equal(ws.records.length,346);
  assert.equal(ws.batches[0].name,'workbook-uji.xlsx');
  assert.equal(ws.records.filter((r:WorkView)=>r.issues.some(i=>['V-05','V-07','V-08'].includes(i.code))).length,22);
  assert.equal((await request('/imports/sample','POST',{})).res.status,409);
  const duplicate=ws.records.filter((r:WorkView)=>r.raw.wo==='260037');assert.equal(duplicate.length,2);assert.notEqual(duplicate[0].id,duplicate[1].id);
  assert.equal((await request(`/records/${duplicate[0].id}/approve`,'POST',{mode:'paket',revision:duplicate[0].revision})).res.status,400);
  const p=ws.profiles.find((p:any)=>p.ulp==='CIREBON KOTA');
  const {id,version,...profile}=p;
  const people=[{name:'PEMBUAT UJI',title:'TL Teknik',role:'maker'},{name:'PIHAK PERTAMA UJI',title:'Manajer ULP UJI',role:'party1'},{name:'PIHAK KEDUA UJI',title:'Supervisor UJI',role:'party2'}].map(o=>({...o,validFrom:'2026-01-01',validUntil:'2026-12-31'}));
  await ok('/profiles/'+id,'PUT',{...profile,office:'Kantor ULP Cirebon Kota UJI',code:'CIKO-UJI',confirmed:true,unitsConfirmed:true,validFrom:'2026-01-01',validUntil:'2026-12-31',officials:people});
  for(const template of ws.templates)await ok('/templates/'+template.kind,'PUT',{title:template.title,active:true});
  ws=await ok('/workspace');
  const works=ws.records.filter((r:WorkView)=>r.raw.ulp==='CIREBON KOTA'&&Number(r.raw.jtr)>0&&r.raw.jtm===0&&[r.raw.trafo50,r.raw.trafo100,r.raw.trafo160,r.raw.trafo250].every(v=>v===0)&&r.raw.energization==='SELESAI DAN NYALA'&&!r.issues.some(i=>i.code==='V-05')).slice(0,3) as WorkView[];
  assert.equal(works.length,3);
  for(const [index,work] of works.entries()) {
    const month=romanMonth(work.supplement.datePT);
    const supplement={...work.supplement,numberPT:`00${index+1}.BA.PT/ULP-CIKO-UJI/${month}/2026`,numberSTOP:`00${index+1}.BA.STOP/ULP-CIKO-UJI/${month}/2026`,makerName:people[0].name,makerTitle:people[0].title,party1Name:people[1].name,party1Title:people[1].title,party2Name:people[2].name,party2Title:people[2].title,spkFull:'SPK-LENGKAP-UJI/2026'};
    const assets=work.assets.map(a=>({...a,state:a.type==='SUTR'?'present':'na',quantity:a.type==='SUTR'?Number(work.raw.jtr):null}));
    const updated=await ok('/records/'+work.id,'PATCH',{revision:work.revision,supplement,assets,assetsConfirmed:true});
    assert.equal(updated.status,'ready',JSON.stringify(updated.issues));
    assert.equal((await request('/records/'+work.id,'PATCH',{revision:work.revision,supplement:{makerName:'STALE'}})).res.status,409);
    if(index===0){
      const url=base+`/records/${work.id}/preview`;
      const headers={Cookie:cookie};
      assert.equal((await fetch(url+`?kind=stop&mode=stop&revision=${work.revision}`,{headers})).status,409);
      assert.equal((await fetch(url+'?kind=pt&mode=stop',{headers})).status,400);
      const current=await fetch(url+`?kind=stop&mode=stop&revision=${updated.revision}`,{headers});
      assert.equal(current.status,200);
      assert.equal(Buffer.from(await current.arrayBuffer()).subarray(0,4).toString(),'%PDF');
    }
    await ok(`/records/${work.id}/submit`,'POST',{mode:'paket',revision:updated.revision});
    await ok(`/records/${work.id}/approve`,'POST',{mode:'paket',revision:updated.revision});
  }
  ws=await ok('/workspace');
  const approved=ws.records.filter((r:WorkView)=>works.some(w=>w.id===r.id));assert(approved.every((r:WorkView)=>r.status==='approved'));
  const payload={ids:works.map(w=>w.id),mode:'paket'};
  const [a,b]=await Promise.all([ok('/jobs','POST',payload),ok('/jobs','POST',payload)]);assert.equal(a.id,b.id);
  const job=await waitForJob(a.id);
  assert.equal(job.status,'succeeded',JSON.stringify(job.items));assert.equal(job.completed,6);
  const pdfs=job.artifacts.filter((a:any)=>a.format==='pdf'),workbooks=job.artifacts.filter((a:any)=>a.format==='xlsx');
  assert.equal(pdfs.length,6);assert.equal(workbooks.length,3);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,6);
  const pdf=await fetch(base+'/files/'+pdfs[0].id,{headers:{Cookie:cookie}});
  assert.equal(pdf.status,200);const bytes=new Uint8Array(await pdf.arrayBuffer());assert.equal(Buffer.from(bytes.subarray(0,4)).toString(),'%PDF');
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const parsedTask=getDocument({data:bytes,useSystemFonts:true}),parsed=await parsedTask.promise;
  assert.equal(parsed.numPages,1);const content=await(await parsed.getPage(1)).getTextContent();const printable=content.items.map((i:any)=>i.str).join(' ');
  assert.match(printable,/CIREBON/);assert.doesNotMatch(printable,/#REF!|#VALUE!|Sukabumi|Cibadak|DRAF|\bbaris \d+\s*\|/);await parsedTask.destroy();
  assert.deepEqual(Object.values(job.sourceFiles),['workbook-uji.xlsx']);
  const archiveMonths=['Februari-2026','Maret-2026','Januari-2026'];
  const expectedDocs=archiveMonths.flatMap((month,index)=>{
    const work=works[index],stem=`${index+1}.${work.raw.wo}_${work.raw.customer}_${month}`;
    return ['PDF/Pemasukan Tegangan/'+stem+'.pdf','PDF/BA STOP/'+stem+'.pdf','Excel/'+stem+'.xlsx']
      .map(file=>({month,file}));
  });
  for(const layout of ['all','monthly']){
    const url=base+'/jobs/'+a.id+'/download'+(layout==='monthly'?'?layout=monthly':'');
    const zip=await fetch(url,{headers:{Cookie:cookie}});
    assert.equal(zip.status,200);
    assert.match(zip.headers.get('content-disposition')??'',/^attachment; filename="?BA_workbook-uji_2026\.zip"?$/);
    const archive=XLSX.CFB.read(Buffer.from(await zip.arrayBuffer()),{type:'buffer'});
    const files=(archive.FullPaths as string[]).filter(name=>!name.endsWith('/')&&!name.endsWith('/\u0001Sh33tJ5')).map(name=>name.replace(/^Root Entry\//,''));
    assert.deepEqual(files.sort(),expectedDocs.map(({month,file})=>layout==='monthly'?month+'/'+file:file).sort());
  }
  assert.equal((await request('/jobs/'+a.id+'/download?layout=invalid')).res.status,400);
  const historyPlan=await ok('/jobs/history-preview','POST',{ids:[a.id]});
  const removed=await ok('/jobs/history','DELETE',{ids:[a.id],planHash:historyPlan.planHash,confirmed:true});
  assert.equal(removed.numbersReleased,6);
  const clean=await ok('/workspace');
  assert.equal(clean.metrics.generatedPDFs,0);
  assert(!clean.jobs.some((j:any)=>j.id===a.id));
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,0);
  assert.equal((await request('/jobs/'+a.id)).res.status,404);
  assert.equal((await fetch(base+'/files/'+pdfs[0].id,{headers:{Cookie:cookie}})).status,404);
  assert.equal((await request('/jobs','POST',payload)).res.status,400);
  for(const record of clean.records.filter((r:WorkView)=>payload.ids.includes(r.id))){
    assert.equal(record.status,'ready');
    await ok(`/records/${record.id}/submit`,'POST',{mode:'paket',revision:record.revision});
    await ok(`/records/${record.id}/approve`,'POST',{mode:'paket',revision:record.revision});
  }
  const reissued=await waitForJob((await ok('/jobs','POST',payload)).id);
  assert.notEqual(reissued.id,a.id);
  assert.equal(reissued.status,'succeeded');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,6);
  await ok('/admin/users','POST',{name:'OPERATOR CILIMUS UJI',email:'operator@arus.test',password:'test-password-long',roles:['operator'],units:['CILIMUS']});
  const operator=await request('/auth/login','POST',{email:'operator@arus.test',password:'test-password-long'});const opCookie=operator.res.headers.get('set-cookie')!.split(';')[0];
  const scoped=await request('/workspace','GET',undefined,opCookie);assert(scoped.payload.records.every((w:WorkView)=>w.raw.ulp==='CILIMUS'));
  assert.equal((await request('/jobs','POST',payload,opCookie)).res.status,403);
  assert.equal((await fetch(base+`/records/${works[0].id}/preview`,{headers:{Cookie:opCookie}})).status,404);
  for(const file of reissued.artifacts)assert.equal((await fetch(base+'/files/'+file.id,{headers:{Cookie:opCookie}})).status,404);
  const original=(await ok('/workspace')).records.find((w:WorkView)=>w.id===works[0].id);
  const changed=await ok('/records/'+original.id,'PATCH',{revision:original.revision,supplement:{makerTitle:'DIUBAH UJI'}});assert.equal(changed.approval,null);
  assert.equal((await request('/jobs','POST',{ids:[original.id],mode:'paket'})).res.status,400);
  assert.equal((await request('/records/'+original.id,'PATCH',{revision:changed.revision,corrections:{vendor:'VENDOR BARU UJI'},reason:'Dasar koreksi vendor telah diperiksa.'})).res.status,200);
  const corrected=(await ok('/workspace')).records.find((w:WorkView)=>w.id===original.id);assert.notEqual(corrected.raw.vendor,corrected.sourceRaw.vendor);
  const invalid=await request('/profiles/'+id,'PUT',{...profile,office:'',code:'CIKO',confirmed:true,unitsConfirmed:true});assert.equal(invalid.res.status,400);
  const numbering={pt:'{seq}.BA.PT/ULP-{code}/{month}/{year}',stop:'{seq}.BA.STOP/ULP-{code}/{month}/{year}',width:3,confirmed:true};
  await ok('/admin/numbering','PUT',numbering);
  const planInput={ids:works.slice(1).map(w=>w.id),mode:'paket',startPT:10,startSTOP:10,apply:false};
  const plan=await ok('/records/number-plan','POST',planInput);
  assert.equal(plan.items[0].numberPT,`010.BA.PT/ULP-CIKO-UJI/${romanMonth(works[1].supplement.datePT)}/2026`);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,6);
  await ok('/admin/numbering','PUT',{...numbering,width:4});
  assert.equal((await request('/records/number-plan','POST',{...planInput,apply:true,planHash:plan.hash})).res.status,409);
  await ok('/admin/numbering','PUT',numbering);
  const freshPlan=await ok('/records/number-plan','POST',planInput);
  await ok('/records/number-plan','POST',{...planInput,apply:true,planHash:freshPlan.hash});
  assert.equal((await ok('/workspace')).records.find((w:WorkView)=>w.id===works[1].id).approval,null);
  assert.equal((await request('/records/number-plan','POST',{...planInput,startPT:1,startSTOP:1})).res.status,409);
  const duplicateNow=(await ok('/workspace')).records.find((w:WorkView)=>w.id===duplicate[0].id);
  const reviewed=await ok(`/records/${duplicateNow.id}/review`,'POST',{code:'V-05',field:'wo',reason:'Dua objek pekerjaan berbeda telah diperiksa pada dokumen uji.',revision:duplicateNow.revision,mode:'paket'});
  assert(reviewed.issues.find((i:any)=>i.code==='V-05').resolved);
  const reviewerInput={...duplicateNow.supplement,makerName:'PERUBAHAN UJI'};
  const resetReview=await ok('/records/'+duplicateNow.id,'PATCH',{revision:reviewed.revision,supplement:reviewerInput});
  assert(!resetReview.issues.find((i:any)=>i.code==='V-05').resolved);
  const backupPath=path.join(scratch,'verification-backup');
  execFileSync(process.execPath,['server/backup.ts',backupPath],{env:{...process.env,ARUS_DATA_DIR:scratch},stdio:'pipe'});
  const restorePath=path.join(scratch,'verification-restore');
  execFileSync(process.execPath,['server/restore.ts',backupPath],{env:{...process.env,ARUS_DATA_DIR:restorePath},stdio:'pipe'});
  const {DatabaseSync}=await import('node:sqlite');
  const restored=new DatabaseSync(path.join(restorePath,'arus.sqlite'));
  assert.equal((restored.prepare('SELECT COUNT(*) AS n FROM records').get() as any).n,346);
  assert.equal((restored.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,6);
  const restoredFile=restored.prepare('SELECT path FROM artifacts LIMIT 1').get() as any;
  assert(restoredFile.path.startsWith(restorePath));assert(existsSync(restoredFile.path));restored.close();
  const accounts=await ok('/admin/users');
  const operatorAccount=accounts.find((u:any)=>u.email==='operator@arus.test');
  await ok('/admin/users/'+operatorAccount.id,'PUT',{name:'OPERATOR AKSES BARU UJI',roles:['operator'],units:['SUMBER']});
  assert.equal((await request('/workspace','GET',undefined,opCookie)).res.status,401);
  const self=accounts.find((u:any)=>u.email==='admin@arus.test');
  assert.equal((await request('/admin/users/'+self.id,'PUT',{name:self.name,roles:['operator'],units:['*']})).res.status,400);
  const oldFile=db.prepare('SELECT id,path FROM artifacts LIMIT 1').get() as any;
  const oldDate=new Date(Date.now()-400*86400000);utimesSync(oldFile.path,oldDate,oldDate);
  const {maintain}=await import('../server/maintenance.ts');
  assert.equal(maintain().filesRemoved,1);
  assert.equal((await fetch(base+'/files/'+oldFile.id,{headers:{Cookie:cookie}})).status,410);
  assert.equal((await fetch(base+'/jobs/'+reissued.id+'/download',{headers:{Cookie:cookie}})).status,410);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reservations').get() as any).n,6);
  delete process.env.ARUS_SAMPLE_FILE;
  assert.equal((await ok('/workspace')).sampleAvailable,true);
  const builtInSample=await ok('/imports/sample','POST',{});
  assert.equal(builtInSample.count,10);
  assert.equal(builtInSample.completed,10);
  assert.equal((await request('/imports/sample','POST',{})).res.status,409);
  assert.equal((await fetch(base+'/auth/logout',{method:'POST',headers:{Cookie:cookie}})).status,403);
  const logout=await request('/auth/logout','POST',undefined,cookie);
  assert.equal(logout.res.status,200);
  assert.match(logout.res.headers.get('set-cookie')??'',/^arus_session=;.*Path=\/.*HttpOnly.*SameSite=Strict/i);
  assert.equal((await request('/workspace','GET',undefined,cookie)).res.status,401);
  assert.equal((await request('/auth/session','GET',undefined,cookie)).payload.user,null);
  assert.equal((await request('/auth/logout','POST',undefined,cookie)).res.status,200);
});

test('login rate limits follow the trusted gateway client and ignore untrusted forwarding',async t=>{
  const token='gateway-token-for-dummy-test';
  const prior=process.env.ARUS_GATEWAY_TOKEN;
  process.env.ARUS_GATEWAY_TOKEN=token;
  const apiPort=(server.address() as {port:number}).port;
  const trusted=createGateway({apiPort,webPort:apiPort,token,trustedProxyIp:'127.0.0.1'});
  const direct=createGateway({apiPort,webPort:apiPort,token});
  t.after(async()=>{
    if(prior===undefined)delete process.env.ARUS_GATEWAY_TOKEN;
    else process.env.ARUS_GATEWAY_TOKEN=prior;
    await Promise.all([trusted,direct].map(gateway=>new Promise<void>(resolve=>gateway.close(()=>resolve()))));
  });
  await Promise.all([trusted,direct].map(gateway=>once(gateway.listen(0,'127.0.0.1'),'listening')));
  const url=(gateway:typeof trusted)=>`http://127.0.0.1:${(gateway.address() as {port:number}).port}/api`;
  const login=async (origin:string,headers:Record<string,string>)=>{
    const response=await fetch(origin+'/auth/login',{
      method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'arus',...headers},
      body:JSON.stringify({email:'unknown@arus.test',password:'test-password-long'}),
    });
    await response.body?.cancel();
    return response.status;
  };
  const first='192.0.2.10',second='192.0.2.11';
  for(let i=0;i<10;i++)assert.equal(await login(url(trusted),{'X-Forwarded-For':first}),401);
  assert.equal(await login(url(trusted),{'X-Forwarded-For':first}),429);
  assert.equal(await login(url(trusted),{'X-Forwarded-For':second}),401);
  assert.equal(await login(base,{[clientIpHeader]:first,[gatewayTokenHeader]:'invalid-token'}),401);
  assert.equal(await login(url(direct),{'X-Forwarded-For':first,[clientIpHeader]:first,[gatewayTokenHeader]:token}),401);
  assert.equal(await login(url(trusted),{'X-Forwarded-For':`${first}, ${second}`}),401);
});
