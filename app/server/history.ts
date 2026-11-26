import {allowed,canAccess,type User} from '../shared/domain.ts';
import {db,hash,transaction,audit,getWork,saveWork} from './store.ts';
import {getJob,jobAllowed,type Job} from './jobs.ts';
import {cleanDeletedArtifacts,queueArtifactRemoval} from './maintenance.ts';

const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
export const isTerminal=(status:string)=>['succeeded','failed','partial_failed'].includes(status);
export function canDeleteHistory(user:User,job:Job):boolean {
  return allowed(user,'admin')||(allowed(user,'reviewer')&&job.owner===user.id);
}
export function hiddenHistory(user:User):Set<string> {
  const rows=db.prepare('SELECT job_id FROM job_history_hidden WHERE user_id=?').all(user.id) as {job_id:string}[];
  return new Set(rows.map(row=>row.job_id));
}

function state(user:User,ids:string[]) {
  const jobs=[...new Set(ids)].map(id=>{
    const job=getJob(id);
    if(!job||!jobAllowed(job,user))throw fail(404,'Riwayat proses tidak ditemukan atau tidak dapat diakses.');
    return job;
  });
  if(jobs.some(job=>!canDeleteHistory(user,job)))throw fail(403,'Penghapusan memerlukan Admin atau Pemeriksa yang membuat proses.');
  const token=hash(JSON.stringify({actor:user.id,jobs:[...jobs].sort((a,b)=>a.id.localeCompare(b.id))}));
  return {jobs,token};
}

export function historyPreview(user:User,ids:string[]) {
  const {jobs,token}=state(user,ids);
  const runningCount=jobs.filter(job=>!isTerminal(job.status)).length;
  return {
    count:jobs.length,canDelete:!runningCount,runningCount,planHash:token,
    jobs:jobs.slice(0,10).map(({id,status,created,total,completed})=>({id,status,created,total,completed})),
    message:runningCount?'Tunggu proses aktif selesai sebelum menghapusnya.':'Nomor surat dari proses ini bisa dipakai kembali. Status pengajuan dan persetujuan terkait direset agar pekerjaan bisa diajukan lagi.',
  };
}

function resetWorkStatus(user:User,jobs:Job[]) {
  const recordIds=new Set(jobs.flatMap(job=>job.items.map(item=>item.snapshot.work.id)));
  const current=new Map([...recordIds].flatMap(id=>{
    const work=getWork(id);
    return work&&canAccess(user,work.raw.ulp)&&(work.submitted||work.approval)?[[id,work] as const]:[];
  }));
  if(!current.size)return [];
  for(const {data} of db.prepare('SELECT data FROM jobs').all() as {data:string}[]){
    const remaining=JSON.parse(data) as Job;
    for(const item of remaining.items){
      const {id,revision}=item.snapshot.work;
      if(!isTerminal(remaining.status)||current.get(id)?.revision===revision)current.delete(id);
    }
  }
  const reset:string[]=[];
  for(const work of current.values()){
    work.submitted=false;
    work.approval=null;
    work.revision++;
    saveWork(work);
    reset.push(work.id);
  }
  return reset;
}

export function deleteHistory(user:User,ids:string[],planHash:string) {
  const result=transaction(()=>{
    const {jobs,token}=state(user,ids);
    if(jobs.some(job=>!isTerminal(job.status)))throw fail(409,'Proses masih berjalan. Riwayat belum dapat dihapus.');
    if(token!==planHash)throw fail(409,'Status proses berubah. Periksa kembali sebelum menghapus riwayat.');
    const paths=db.prepare('SELECT path FROM artifacts WHERE job_id=?');
    const removeFiles=db.prepare('DELETE FROM artifacts WHERE job_id=?');
    const releaseNumbers=db.prepare('DELETE FROM reservations WHERE job_id=?');
    const removeLegacyHistory=db.prepare('DELETE FROM job_history_hidden WHERE job_id=?');
    const removeJob=db.prepare('DELETE FROM jobs WHERE id=?');
    let files=0,numbers=0;
    for(const job of jobs){
      for(const {path} of paths.all(job.id) as {path:string}[])queueArtifactRemoval(path);
      files+=Number(removeFiles.run(job.id).changes);
      numbers+=Number(releaseNumbers.run(job.id).changes);
      removeLegacyHistory.run(job.id);
      removeJob.run(job.id);
    }
    const resetRecords=resetWorkStatus(user,jobs),deletedIds=jobs.map(job=>job.id);
    audit(user.id,'history.deleted',deletedIds.join(','),{count:jobs.length,files,numbers,resetRecords});
    return {count:jobs.length,ids:deletedIds,resetRecords,numbersReleased:numbers};
  });
  cleanDeletedArtifacts();
  return result;
}
