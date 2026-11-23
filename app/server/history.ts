import type {User} from '../shared/domain.ts';
import {db,hash,transaction,audit,now} from './store.ts';
import {getJob,jobAllowed} from './jobs.ts';
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
export const isTerminal=(status:string)=>['succeeded','failed','partial_failed'].includes(status);
export function hiddenHistory(user:User):Set<string> {return new Set((db.prepare('SELECT job_id FROM job_history_hidden WHERE user_id=?').all(user.id) as {job_id:string}[]).map(r=>r.job_id));}
function state(user:User,ids:string[]) {
  const jobs=[...new Set(ids)].map(id=>{const job=getJob(id);if(!job||!jobAllowed(job,user))throw fail(404,'Riwayat proses tidak ditemukan atau tidak dapat diakses.');return job;});
  const token=hash(JSON.stringify({actor:user.id,jobs:jobs.map(j=>({id:j.id,status:j.status,completed:j.completed,total:j.total,data:hash(JSON.stringify(j))})).sort((a,b)=>a.id.localeCompare(b.id))}));
  return {jobs,token};
}
export function historyPreview(user:User,ids:string[]) {
  const {jobs,token}=state(user,ids);
  const running=jobs.filter(j=>!isTerminal(j.status));
  return {count:jobs.length,canDelete:!running.length,runningCount:running.length,planHash:token,jobs:jobs.slice(0,10).map(j=>({id:j.id,status:j.status,created:j.created,total:j.total,completed:j.completed})),message:running.length?'Proses yang masih berjalan tidak dapat dihapus dari riwayat. Tunggu proses selesai.':'Riwayat ini akan dihapus dari daftar Anda. File hasil, pekerjaan, nomor surat, dan audit tetap tersimpan. Pengguna lain tetap dapat melihat riwayat sesuai aksesnya.'};
}
export function deleteHistory(user:User,ids:string[],planHash:string) {
  return transaction(()=>{
    const {jobs,token}=state(user,ids);
    if(jobs.some(j=>!isTerminal(j.status)))throw fail(409,'Proses masih berjalan. Riwayat belum dapat dihapus.');
    if(token!==planHash)throw fail(409,'Status proses berubah. Periksa kembali sebelum menghapus riwayat.');
    let count=0;
    for(const job of jobs)count+=Number(db.prepare('INSERT OR IGNORE INTO job_history_hidden VALUES(?,?,?)').run(user.id,job.id,now()).changes);
    audit(user.id,'history.deleted',jobs.map(j=>j.id).join(','),{count,scope:'personal',filesPreserved:true,numbersPreserved:true});
    return {count,ids:jobs.map(j=>j.id)};
  });
}
