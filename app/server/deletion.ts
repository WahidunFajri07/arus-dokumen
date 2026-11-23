import type { User, Work } from '../shared/domain.ts';
import { allowed, canAccess } from '../shared/domain.ts';
import { db, audit, hash, transaction } from './store.ts';

export type DeleteTarget = { type:'batch'; batchId:string } | { type:'records'; ids:string[] };
type BatchRow = {id:string;name:string;owner:string};
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});

function deletionState(user:User,target:DeleteTarget) {
  if(!allowed(user,'admin')&&!allowed(user,'operator'))throw fail(403,'Hanya Admin atau Operator pemilik impor yang dapat menghapus data.');
  const all=(db.prepare('SELECT data FROM records ORDER BY rowid').all() as {data:string}[]).map(r=>JSON.parse(r.data) as Work);
  let works:Work[];
  if(target.type==='batch') {
    if(!db.prepare('SELECT id FROM batches WHERE id=?').get(target.batchId))throw fail(404,'Batch impor tidak ditemukan.');
    works=all.filter(w=>w.batchId===target.batchId);
  } else {
    const ids=[...new Set(target.ids)];
    works=ids.map(recordId=>{const w=all.find(w=>w.id===recordId);if(!w)throw fail(404,'Salah satu pekerjaan sudah dihapus atau tidak ditemukan.');return w;});
  }
  if(!works.length)throw fail(404,'Tidak ada pekerjaan untuk dihapus.');
  if(works.some(w=>!canAccess(user,w.raw.ulp)))throw fail(403,'Penghapusan mencakup ULP di luar akses akun Anda. Pilih pekerjaan dalam ULP yang dapat diakses.');
  const batchIds=[...new Set(works.map(w=>w.batchId))];
  const batches=batchIds.map(batchId=>db.prepare('SELECT id,name,owner FROM batches WHERE id=?').get(batchId) as BatchRow);
  if(batches.some(b=>!b||(!allowed(user,'admin')&&b.owner!==user.id)))throw fail(403,'Operator hanya dapat menghapus data dari impor miliknya sendiri.');
  const ids=new Set(works.map(w=>w.id)), used=new Set<string>();
  for(const row of db.prepare('SELECT record_id FROM reservations UNION SELECT record_id FROM artifacts').all() as {record_id:string}[])if(ids.has(row.record_id))used.add(row.record_id);
  for(const row of db.prepare('SELECT data FROM jobs').all() as {data:string}[]) {
    const job=JSON.parse(row.data);
    for(const item of job.items??[])if(ids.has(item.snapshot?.work?.id))used.add(item.snapshot.work.id);
  }
  const token=hash(JSON.stringify({actor:user.id,target:target.type==='batch'?target:{type:'records',ids:[...ids].sort()},records:works.map(w=>({id:w.id,revision:w.revision,batchId:w.batchId,submitted:w.submitted,approval:w.approval})).sort((a,b)=>a.id.localeCompare(b.id)),batches:batches.map(b=>({id:b.id,name:b.name,owner:b.owner})).sort((a,b)=>a.id.localeCompare(b.id)),used:[...used].sort()}));
  return {works,batches,used,token,all};
}

export function previewDeletion(user:User,target:DeleteTarget) {
  const state=deletionState(user,target);
  return {
    type:target.type,count:state.works.length,batchCount:state.batches.length,
    batchName:target.type==='batch'?state.batches[0].name:undefined,
    approvedCount:state.works.filter(w=>w.approval).length,blockedCount:state.used.size,
    canDelete:state.used.size===0,planHash:state.token,
    message:state.used.size?`${state.used.size} pekerjaan sudah terkait proses penerbitan atau nomor surat terkunci. Data tersebut tidak dapat dihapus; riwayat dokumen dan nomor tetap dipertahankan.`:'Pekerjaan dan isian suratnya akan dihapus permanen. File Excel asli dan master tidak diubah.',
    records:state.works.slice(0,10).map(w=>({id:w.id,wo:w.raw.wo,customer:w.raw.customer,ulp:w.raw.ulp,blocked:state.used.has(w.id)})),
  };
}

export function deleteImportedData(user:User,target:DeleteTarget,planHash:string) {
  return transaction(()=> {
    const state=deletionState(user,target);
    if(state.used.size)throw fail(409,'Penghapusan dibatalkan: pekerjaan sudah terkait penerbitan atau nomor surat terkunci.');
    if(planHash!==state.token)throw fail(409,'Data berubah sejak konfirmasi dibuka. Tutup dialog dan periksa ulang sebelum menghapus.');
    const deletedIds=state.works.map(w=>w.id);
    for(const recordId of deletedIds)db.prepare('DELETE FROM records WHERE id=?').run(recordId);
    const deletedBatchIds:string[]=[];
    for(const batch of state.batches)if(!db.prepare('SELECT id FROM records WHERE batch_id=? LIMIT 1').get(batch.id)) {
      db.prepare('DELETE FROM batches WHERE id=?').run(batch.id);deletedBatchIds.push(batch.id);
    }
    audit(user.id,target.type==='batch'?'import.deleted':'records.deleted',target.type==='batch'?target.batchId:deletedIds.join(','),{
      count:deletedIds.length,deletedBatchIds,batches:state.batches.map(b=>({id:b.id,name:b.name})),
      records:state.works.map(w=>({id:w.id,wo:w.raw.wo,revision:w.revision,hadApproval:!!w.approval})),
    });
    return {count:deletedIds.length,deletedIds,deletedBatchIds};
  });
}
