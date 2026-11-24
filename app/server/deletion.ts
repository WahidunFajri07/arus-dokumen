import type { User, Work } from '../shared/domain.ts';
import { allowed, canAccess } from '../shared/domain.ts';
import { db, audit, hash, transaction } from './store.ts';
import {DELETE_CONFIRMATION,type DeleteTarget} from '../shared/delete-import.ts';

type BatchRow = {id:string;name:string;owner:string};
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});

function deletionState(user:User,target:DeleteTarget) {
  const admin=allowed(user,'admin');
  if(target.type==='all'&&!admin)throw fail(403,'Hanya Admin yang dapat menghapus seluruh data impor.');
  if(!admin&&!allowed(user,'operator'))throw fail(403,'Hanya Admin atau Operator pemilik impor yang dapat menghapus data.');
  const all=(db.prepare('SELECT data FROM records ORDER BY rowid').all() as {data:string}[]).map(r=>JSON.parse(r.data) as Work);
  let works:Work[];
  if(target.type==='all') {
    works=all.filter(w=>canAccess(user,w.raw.ulp));
  } else if(target.type==='batch') {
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
  if(batches.some(b=>!b||(!admin&&b.owner!==user.id)))throw fail(403,'Operator hanya dapat menghapus data dari impor miliknya sendiri.');
  const ids=new Set(works.map(w=>w.id)), used=new Set<string>(),active=new Set<string>();
  type Link={id:string;record_id:string};
  const related=(table:'reservations'|'artifacts')=>(db.prepare(`SELECT id,record_id FROM ${table} ORDER BY id`).all() as Link[]).filter(link=>ids.has(link.record_id));
  const reservations=related('reservations'),artifacts=related('artifacts');
  for(const link of [...reservations,...artifacts])used.add(link.record_id);
  const jobs:{id:string;status:string;recordIds:string[]}[]=[];
  for(const row of db.prepare('SELECT id,status,data FROM jobs ORDER BY id').all() as {id:string;status:string;data:string}[]) {
    const recordIds:string[]=(JSON.parse(row.data).items??[]).map((item:{snapshot?:{work?:{id:string}}})=>item.snapshot?.work?.id).filter((id:string)=>ids.has(id));
    if(!recordIds.length)continue;
    jobs.push({id:row.id,status:row.status,recordIds});
    for(const id of recordIds){
      used.add(id);
      if(row.status==='queued'||row.status==='running')active.add(id);
    }
  }
  const blocked=admin?active:used;
  const needsValidation=admin&&(target.type==='all'||used.size>0||works.some(w=>w.submitted||w.approval));
  const token=hash(JSON.stringify({actor:user.id,admin,target:target.type==='records'?{type:'records',ids:[...ids].sort()}:target,records:works.map(w=>({id:w.id,revision:w.revision,batchId:w.batchId,submitted:w.submitted,approval:w.approval})).sort((a,b)=>a.id.localeCompare(b.id)),batches:batches.map(b=>({id:b.id,name:b.name,owner:b.owner})).sort((a,b)=>a.id.localeCompare(b.id)),reservations,artifacts,jobs}));
  return {works,batches,used,active,blocked,needsValidation,token,reservations,artifacts,jobs};
}

export function previewDeletion(user:User,target:DeleteTarget) {
  const state=deletionState(user,target);
  return {
    type:target.type,count:state.works.length,batchCount:state.batches.length,
    batchName:target.type==='batch'?state.batches[0].name:undefined,
    approvedCount:state.works.filter(w=>w.approval).length,blockedCount:state.blocked.size,linkedCount:state.used.size,
    canDelete:state.blocked.size===0,planHash:state.token,needsValidation:state.needsValidation,
    message:state.active.size?`${state.active.size} pekerjaan sedang antre atau diterbitkan. Tunggu proses selesai dan periksa ulang.`:state.blocked.size?`${state.blocked.size} pekerjaan terkait penerbitan atau nomor BA terkunci. Penghapusan data ini memerlukan Admin.`:'Pekerjaan dan isian suratnya akan dihapus permanen dari workspace. File Excel sumber, PDF, riwayat, dan nomor BA tersimpan sebagai arsip.',
    records:state.works.slice(0,10).map(w=>({id:w.id,wo:w.raw.wo,customer:w.raw.customer,ulp:w.raw.ulp,linked:state.used.has(w.id),active:state.active.has(w.id)})),
  };
}

export function deleteImportedData(user:User,target:DeleteTarget,input:{planHash:string;reason?:string;confirmation?:string}) {
  return transaction(()=> {
    const state=deletionState(user,target);
    if(state.active.size)throw fail(409,'Pekerjaan masih antre atau diterbitkan. Periksa ulang setelah proses selesai.');
    if(state.blocked.size)throw fail(409,'Pekerjaan terkait penerbitan atau nomor BA terkunci hanya dapat dihapus oleh Admin.');
    if(input.planHash!==state.token)throw fail(409,'Data berubah sejak konfirmasi dibuka. Periksa ulang sebelum menghapus.');
    const reason=input.reason?.trim();
    if(state.needsValidation&&(!reason||input.confirmation!==DELETE_CONFIRMATION))throw fail(400,`Isi alasan penghapusan dan ketik ${DELETE_CONFIRMATION} untuk mengonfirmasi.`);
    const deletedIds=state.works.map(w=>w.id);
    const removeRecord=db.prepare('DELETE FROM records WHERE id=?');
    for(const recordId of deletedIds)removeRecord.run(recordId);
    const deletedBatchIds:string[]=[];
    for(const batch of state.batches)if(!db.prepare('SELECT id FROM records WHERE batch_id=? LIMIT 1').get(batch.id)) {
      db.prepare('DELETE FROM batches WHERE id=?').run(batch.id);deletedBatchIds.push(batch.id);
    }
    audit(user.id,target.type==='records'?'records.deleted':'import.deleted',target.type==='all'?'all':target.type==='batch'?target.batchId:deletedIds.join(','),{
      scope:target.type,reason,count:deletedIds.length,deletedBatchIds,batches:state.batches.map(b=>({id:b.id,name:b.name})),
      archived:{jobs:state.jobs.map(job=>job.id),artifacts:state.artifacts.length,reservations:state.reservations.length},
      records:state.works.map(w=>({id:w.id,wo:w.raw.wo,revision:w.revision,hadApproval:!!w.approval})),
    });
    return {count:deletedIds.length,deletedIds,deletedBatchIds};
  });
}
