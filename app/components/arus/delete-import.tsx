'use client';
import {useEffect,useState} from 'react';
import {AlertTriangle,LoaderCircle,Trash2,LockKeyhole} from 'lucide-react';
import {Button,Modal,Badge} from './ui';
import {api,post} from '../../shared/client';

export type DeleteTarget={type:'batch';batchId:string}|{type:'records';ids:string[]};
type Plan={type:string;count:number;batchCount:number;batchName?:string;approvedCount:number;blockedCount:number;canDelete:boolean;planHash:string;message:string;records:{id:string;wo:string;customer:string;ulp:string;blocked:boolean}[]};
type Result={count:number;deletedIds:string[];deletedBatchIds:string[]};

export function DeleteImportDialog({target,onClose,onDeleted,notify}:{target:DeleteTarget;onClose:()=>void;onDeleted:(result:Result)=>Promise<void>;notify:(message:string,error?:boolean)=>void}) {
  const [plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const key=JSON.stringify(target);
  useEffect(()=>{let cancelled=false;setPlan(null);setError('');setConfirmed(false);post<Plan>('/imports/delete-preview',target).then(p=>{if(!cancelled)setPlan(p);}).catch(e=>{if(!cancelled)setError(e.message);});return()=>{cancelled=true;};},[key]);
  const remove=async()=> {
    if(!plan||!confirmed)return;
    setBusy(true);setError('');
    try {
      const result=await api<Result>(target.type==='batch'?'/imports/'+target.batchId:'/records',{method:'DELETE',body:JSON.stringify({...(target.type==='records'?{ids:target.ids}:{}),planHash:plan.planHash,confirmed:true})});
      await onDeleted(result);notify(`${result.count} pekerjaan berhasil dihapus.`);
    } catch(e) {setError((e as Error).message);setConfirmed(false);}
    finally {setBusy(false);}
  };
  return <Modal title={target.type==='batch'?'Hapus batch impor?':'Hapus pekerjaan terpilih?'} description="Periksa data yang akan dihapus sebelum melanjutkan." onClose={()=>{if(!busy)onClose();}} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Batal</Button><Button variant="danger" loading={busy} disabled={!plan?.canDelete||!confirmed||!!error} onClick={remove}><Trash2 size={15}/> Hapus {plan?.count??''} pekerjaan</Button></>}>
    {!plan&&!error&&<div className="delete-loading"><LoaderCircle className="spin" size={20}/> Memeriksa data dan riwayat penerbitan…</div>}
    {error&&<div className="callout warning" role="alert"><AlertTriangle size={19}/><p>{error}</p></div>}
    {plan&&<><div className="delete-summary"><div className="delete-symbol">{plan.canDelete?<Trash2 size={23}/>:<LockKeyhole size={23}/>}</div><div><h3>{plan.count} pekerjaan · {plan.batchCount} batch</h3><p>{plan.batchName||'Sesuai pekerjaan yang dipilih pada tabel.'}</p></div></div><div className={'callout '+(plan.canDelete?'':'warning')}><AlertTriangle size={17}/><p>{plan.message}</p></div>{plan.approvedCount>0&&plan.canDelete&&<p className="delete-note">Persetujuan pada {plan.approvedCount} pekerjaan yang belum diterbitkan juga akan dihapus.</p>}<div className="delete-records">{plan.records.map(r=><div key={r.id}><div><strong>{r.wo}</strong><span>{r.customer} · {r.ulp}</span></div>{r.blocked&&<Badge tone="amber">Terkunci</Badge>}</div>)}</div>{plan.count>plan.records.length&&<p className="delete-note">dan {plan.count-plan.records.length} pekerjaan lainnya.</p>}{plan.canDelete&&<label className="checkbox-label"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/><span>Saya memahami bahwa {plan.count} pekerjaan ini akan dihapus permanen dan tidak dapat dikembalikan melalui aplikasi.</span></label>}</>}
  </Modal>;
}
