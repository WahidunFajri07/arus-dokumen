import { writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { User, Work, Mode, Kind } from '../shared/domain.ts';
import { kinds, canAccess, validate, csvCell } from '../shared/domain.ts';
import { db, id, now, hash, audit, records, getWork, approvalHash, snapshot, profileFor, templatesFor, transaction, dataDir } from './store.ts';
import { renderPDF, type DocumentSnapshot } from './pdf.ts';
import { renderExcel } from './excel.ts';
import {checkSequenceClaims,numberOrganization} from './sequences.ts';

type JobItem={snapshot:DocumentSnapshot;status:'pending'|'succeeded'|'failed';error?:string};
export type Job={id:string;owner:string;created:string;status:string;mode:Mode;items:JobItem[];completed:number;total:number};
const running=new Set<string>();
type ArtifactFormat='pdf'|'xlsx';
async function saveArtifact(job:Job,item:JobItem,kind:Mode,format:ArtifactFormat,render:()=>Promise<Buffer>) {
  const {work}=item.snapshot;
  const previous=db.prepare('SELECT id,path FROM artifacts WHERE job_id=? AND record_id=? AND kind=? AND format=?').get(job.id,work.id,kind,format) as {id:string;path:string}|undefined;
  if(previous&&existsSync(previous.path))return;
  const buffer=await render();
  const prefix=kind==='pt'?'BA-PT':kind==='stop'?'BA-STOP':'BA-PT-STOP';
  const name=`${prefix}_${work.raw.ulp}_${work.raw.wo}_${work.id.slice(0,8)}.${format}`.replace(/[^a-zA-Z0-9_.-]/g,'_');
  const artifactId=previous?.id??id(),filePath=path.join(dataDir,'artifacts',`${artifactId}.${format}`);
  const temporary=filePath+'.tmp';
  try {
    writeFileSync(temporary,buffer);
    renameSync(temporary,filePath);
  } finally {rmSync(temporary,{force:true});}
  db.prepare('INSERT INTO artifacts(id,job_id,record_id,kind,path,name,hash,format) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash').run(artifactId,job.id,work.id,kind,filePath,name,hash(buffer),format);
}
function persist(job:Job) { db.prepare('UPDATE jobs SET status=?,data=? WHERE id=?').run(job.status,JSON.stringify(job),job.id); }
export function getJob(jobId:string):Job|undefined { const row=db.prepare('SELECT data FROM jobs WHERE id=?').get(jobId) as any;return row?JSON.parse(row.data):undefined; }
export function jobAllowed(job:Job,user:User) {return job.items.every(i=>canAccess(user,i.snapshot.work.raw.ulp));}
export function canRetryJob(job:Job) {return ['failed','partial_failed'].includes(job.status)&&job.items.some(i=>i.status!=='succeeded'&&getWork(i.snapshot.work.id));}
export function createJob(user:User, works:Work[],mode:Mode) {
  if(!works.length) throw new Error('Pilih minimal satu pekerjaan.');
  const all=records();
  for(const work of works) {
    const issues=validate(work,{profile:profileFor(work),templates:templatesFor(work),duplicate:all.filter(w=>w.raw.wo===work.raw.wo).length>1,mode});
    if(issues.some(i=>i.severity==='error'||(i.severity==='review'&&!i.resolved))) throw new Error(`WO ${work.raw.wo} belum lolos validasi.`);
    if(!work.approval||work.approval.mode!==mode||work.approval.hash!==approvalHash(work,mode)) throw new Error(`WO ${work.raw.wo} belum disetujui untuk mode ini atau data berubah.`);
  }
  const key=hash(JSON.stringify({mode,records:works.map(w=>[w.id,w.revision,w.approval?.hash]).sort()}));
  const existing=db.prepare('SELECT id FROM jobs WHERE key=?').get(key) as any;
  if(existing) {const job=getJob(existing.id)!;const restored=db.prepare('DELETE FROM job_history_hidden WHERE user_id=? AND job_id=?').run(user.id,job.id);if(restored.changes)audit(user.id,'history.restored',job.id,{reason:'generation_requested'});if(['failed','partial_failed'].includes(job.status)) runJob(job.id);return job;}
  const job:Job={id:id(),owner:user.id,created:now(),status:'queued',mode,items:works.map(work=>({snapshot:{...snapshot(work,mode) as DocumentSnapshot,volumeFormat:'three-decimals'},status:'pending'})),completed:0,total:works.length*kinds(mode).length};
  transaction(()=> {
    if(works.some(work=>getWork(work.id)?.revision!==work.revision))throw new Error('Data pekerjaan berubah atau sudah dihapus. Muat ulang sebelum menerbitkan.');
    checkSequenceClaims(job.items.map(item=>item.snapshot.work),kinds(mode));
    db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run(job.id,user.id,key,job.status,job.created,JSON.stringify(job));
    for(const work of works) for(const kind of kinds(mode)) {
      const number=kind==='pt'?work.supplement.numberPT:work.supplement.numberSTOP;
      try {db.prepare('INSERT INTO reservations VALUES(?,?,?,?,?,?,?)').run(id(),numberOrganization(work,kind)!,kind,number,work.id,work.revision,job.id);} catch {throw new Error(`Nomor ${number} sudah dikunci/diterbitkan. Gunakan riwayat atau perbaiki nomor, pratinjau, dan setujui ulang.`);}
    }
    audit(user.id,'job.queued',job.id,{records:works.map(w=>w.id),mode});
  });
  runJob(job.id);
  return job;
}
export function runJob(jobId:string) {
  if(running.has(jobId))return true;
  const queued=transaction(()=>{
    const job=getJob(jobId);
    if(!job||job.status==='succeeded')return false;
    if(['failed','partial_failed'].includes(job.status)){
      if(!canRetryJob(job))return false;
      job.status='queued';persist(job);
    }
    return true;
  });
  if(!queued)return false;
  running.add(jobId);
  setImmediate(async()=> {
    const job=getJob(jobId);
    if(!job){running.delete(jobId);return;}
    job.status='running';persist(job);
    try {
      for(const item of job.items) {
        if(item.status==='succeeded') continue;
        if(!getWork(item.snapshot.work.id)){
          item.status='failed';item.error='Data impor sudah dihapus oleh Admin.';
          continue;
        }
        try {
          const {snapshot}=item;
          const document:DocumentSnapshot={...snapshot,volumeFormat:snapshot.volumeFormat??(snapshot.work.volumeSources?'source':'legacy')};
          for(const kind of kinds(job.mode))await saveArtifact(job,item,kind,'pdf',()=>renderPDF(document,kind,true));
          await saveArtifact(job,item,job.mode,'xlsx',()=>renderExcel(document,job.mode));
          item.status='succeeded';delete item.error;
        } catch(error) {item.status='failed';item.error=error instanceof Error?error.message:'Render gagal.';}
        job.completed=(db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE job_id=? AND format='pdf'").get(job.id) as {n:number}).n;
        persist(job);
        await new Promise(resolve=>setImmediate(resolve));
      }
      job.status=job.items.every(i=>i.status==='succeeded')?'succeeded':job.items.some(i=>i.status==='succeeded')?'partial_failed':'failed';
      audit(job.owner,'job.'+job.status,job.id,{completed:job.completed,total:job.total});
    } finally {persist(job);running.delete(jobId);}
  });
  return true;
}
export function manifest(job:Job) {
  const rows=[['record_id','sheet','baris','ULP','WO','jenis','nomor_BA','versi_template','nama_file','status_paket','alasan','nama_file_excel']];
  const files=db.prepare('SELECT name FROM artifacts WHERE job_id=? AND record_id=? AND kind=? AND format=?');
  for(const item of job.items) for(const kind of kinds(job.mode)) {
    const w=item.snapshot.work;
    const pdf=files.get(job.id,w.id,kind,'pdf') as {name:string}|undefined;
    const excel=files.get(job.id,w.id,job.mode,'xlsx') as {name:string}|undefined;
    rows.push([w.id,w.sourceSheet,String(w.sourceRow),String(w.raw.ulp),String(w.raw.wo),kind,kind==='pt'?w.supplement.numberPT:w.supplement.numberSTOP,String(item.snapshot.templates.find(t=>t.kind===kind)?.version),pdf?.name??'',item.status,item.error??'',excel?.name??'']);
  }
  return '\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
export function recoverJobs() {
  for(const row of db.prepare("SELECT id FROM jobs WHERE status IN ('queued','running')").all() as any[]) runJob(row.id);
}
