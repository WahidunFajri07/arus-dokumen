'use client';
import {useEffect,useState} from 'react';
import {AlertTriangle,LoaderCircle,Trash2,LockKeyhole} from 'lucide-react';
import {Button,Modal,Badge,Field} from './ui';
import {api,post} from '../../shared/client';
import {DELETE_CONFIRMATION,type DeleteTarget} from '../../shared/delete-import';

export type {DeleteTarget} from '../../shared/delete-import';
type Plan={count:number;batchCount:number;batchName?:string;approvedCount:number;linkedCount:number;canDelete:boolean;needsValidation:boolean;planHash:string;message:string;records:{id:string;wo:string;customer:string;ulp:string;linked:boolean;active:boolean}[]};
type Result={count:number;deletedIds:string[];deletedBatchIds:string[]};

export function DeleteImportDialog({target,onClose,onDeleted,notify}:{target:DeleteTarget;onClose:()=>void;onDeleted:(result:Result)=>Promise<void>;notify:(message:string,error?:boolean)=>void}) {
  const [plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const [reason,setReason]=useState(''),[confirmation,setConfirmation]=useState(''),[attempt,setAttempt]=useState(0);
  const key=JSON.stringify(target);
  useEffect(()=>{let cancelled=false;setPlan(null);setError('');setConfirmed(false);setConfirmation('');post<Plan>('/imports/delete-preview',target).then(p=>{if(!cancelled)setPlan(p);}).catch(e=>{if(!cancelled)setError(e.message);});return()=>{cancelled=true;};},[key,attempt]);
  const valid=!!plan?.canDelete&&confirmed&&!error&&(!plan.needsValidation||(reason.trim()&&confirmation.trim()===DELETE_CONFIRMATION));
  const title=target.type==='all'?'Hapus semua data impor?':target.type==='batch'?'Hapus batch impor?':'Hapus pekerjaan terpilih?';
  const remove=async()=> {
    if(!plan||!valid)return;
    setBusy(true);setError('');
    try {
      const url=target.type==='all'?'/imports':target.type==='batch'?'/imports/'+target.batchId:'/records';
      const result=await api<Result>(url,{method:'DELETE',body:JSON.stringify({
        ...(target.type==='records'?{ids:target.ids}:{}),planHash:plan.planHash,confirmed:true,
        ...(plan.needsValidation?{reason:reason.trim(),confirmation:confirmation.trim()}:{}),
      })});
      await onDeleted(result);notify(`${result.count} pekerjaan berhasil dihapus.`);
    } catch(e) {setError((e as Error).message);setConfirmed(false);}
    finally {setBusy(false);}
  };
  return <Modal title={title} description="Periksa data yang akan dihapus sebelum melanjutkan." onClose={()=>{if(!busy)onClose();}} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Batal</Button>{(error||(plan&&!plan.canDelete))&&<Button variant="secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>Periksa ulang</Button>}<Button variant="danger" loading={busy} disabled={!valid} onClick={remove}><Trash2 size={15}/> Hapus {plan?.count??''} pekerjaan</Button></>}>
    {!plan&&!error&&<div className="delete-loading"><LoaderCircle className="spin" size={20}/> Memeriksa data dan riwayat penerbitan…</div>}
    {error&&<div className="callout warning" role="alert"><AlertTriangle size={19}/><p>{error}</p></div>}
    {plan&&<>
      <div className="delete-summary"><div className="delete-symbol">{plan.canDelete?<Trash2 size={23}/>:<LockKeyhole size={23}/>}</div><div><h3>{plan.count} pekerjaan · {plan.batchCount} batch</h3><p>{plan.batchName||(target.type==='all'?'Semua batch dalam akses akun Anda.':'Sesuai pekerjaan yang dipilih pada tabel.')}</p></div></div>
      <div className={'callout '+(plan.needsValidation||!plan.canDelete?'warning':'')}><AlertTriangle size={17}/><p>{plan.message}</p></div>
      {plan.approvedCount>0&&plan.canDelete&&<p className="delete-note">Daftar ini mencakup {plan.approvedCount} pekerjaan dengan persetujuan.</p>}
      {plan.linkedCount>0&&<p className="delete-note">{plan.linkedCount} pekerjaan terkait penerbitan atau nomor BA terkunci.</p>}
      <div className="delete-records">{plan.records.map(r=><div key={r.id}><div><strong>{r.wo}</strong><span>{r.customer} · {r.ulp}</span></div>{r.linked&&<Badge tone="amber">{r.active?'Sedang diproses':'Terkunci'}</Badge>}</div>)}</div>
      {plan.count>plan.records.length&&<p className="delete-note">dan {plan.count-plan.records.length} pekerjaan lainnya.</p>}
      {plan.canDelete&&plan.needsValidation&&<div className="form-grid">
        <Field label="Alasan penghapusan"><textarea value={reason} maxLength={500} disabled={busy} onChange={e=>setReason(e.target.value)}/></Field>
        <Field label={`Ketik ${DELETE_CONFIRMATION}`}><input value={confirmation} maxLength={20} autoComplete="off" disabled={busy} onChange={e=>setConfirmation(e.target.value)}/></Field>
      </div>}
      {plan.canDelete&&<label className="checkbox-label"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/><span>Saya memahami bahwa {plan.count} pekerjaan ini akan dihapus permanen dan tidak dapat dikembalikan melalui aplikasi.</span></label>}
    </>}
  </Modal>;
}
