'use client';
import {useState,useEffect} from 'react';
import {FileText,FolderOpen,Trash2,Plus,RefreshCw,AlertTriangle,LoaderCircle} from 'lucide-react';
import {Button,StatusBadge,Empty,Modal} from './ui';
import {api,post,timeLabel} from '../../shared/client';
import type {JobView,Workspace} from '../../shared/client';

type DeleteResult={ids:string[];count:number;resetRecords:string[];numbersReleased:number};
type DeletePlan={count:number;canDelete:boolean;planHash:string;message:string;jobs:Pick<JobView,'id'|'status'|'created'|'completed'|'total'>[]};
type Props={data:Workspace;refresh:()=>Promise<void>;notify:(s:string,e?:boolean)=>void;newProcess:()=>void;openJob:(id:string)=>void;onDeleted:(result:DeleteResult)=>void};
const ended=(status:string)=>['succeeded','partial_failed','failed'].includes(status);

export function ProcessHistory(p:Props) {
  const [deleting,setDeleting]=useState<string[]|null>(null);
  const finished=p.data.jobs.filter(job=>job.canDelete&&ended(job.status));
  async function onDeleted(result:DeleteResult) {
    p.onDeleted(result);
    setDeleting(null);
    p.notify(`${result.count} proses dihapus. ${result.numbersReleased} nomor surat dilepas.`);
    try {await p.refresh();}catch(error){p.notify((error as Error).message,true);}
  }

  return <>
    <div className="page-title">
      <div><h1>Riwayat dokumen<span className="title-dot">.</span></h1><p>Buka hasil penerbitan atau mulai pekerjaan baru.</p></div>
      <Button onClick={p.newProcess}><Plus size={16}/> Buat proses baru</Button>
    </div>
    <div className="stats-grid history-stats">
      <div className="stat-card"><span>Riwayat terlihat</span><strong>{p.data.jobs.length}</strong></div>
      <div className="stat-card"><span>PDF tersimpan</span><strong>{p.data.metrics?.generatedPDFs??p.data.jobs.reduce((n,job)=>n+job.completed,0)}</strong></div>
      <div className="stat-card"><span>Masih diproses</span><strong>{p.data.jobs.filter(job=>!ended(job.status)).length}</strong></div>
    </div>
    <section className="panel">
      <div className="panel-heading">
        <div><h3>Proses penerbitan</h3><p>Menghapus proses akan menghapus hasilnya dan melepas nomor surat terkait.</p></div>
        <div className="button-group">
          <button className="icon-button" aria-label="Muat ulang riwayat" onClick={()=>p.refresh().catch(e=>p.notify(e.message,true))}><RefreshCw size={16}/></button>
          <Button variant="secondary" className="danger-action" disabled={!finished.length} onClick={()=>setDeleting(finished.map(job=>job.id))}><Trash2 size={14}/> Hapus proses selesai</Button>
        </div>
      </div>
      {!p.data.jobs.length?<Empty title="Riwayat Anda kosong" description="Proses penerbitan akan tampil di sini." action={<Button variant="secondary" onClick={p.newProcess}><Plus size={15}/> Mulai proses baru</Button>}/>:
      <div className="table-scroll"><table>
        <thead><tr><th>PROSES</th><th>DIBUAT</th><th>HASIL</th><th>STATUS</th><th>AKSI</th></tr></thead>
        <tbody>{p.data.jobs.map(job=><tr key={job.id}>
          <td><div className="cell-main">
            <div className="file-icon"><FolderOpen size={18}/></div>
            <div><strong>{job.mode==='paket'?'Paket Berita Acara':job.mode==='pt'?'BA Pemasukan Tegangan':'BA STOP'}</strong>
              <small className="muted block">{job.items.length} pekerjaan · #{job.id.slice(0,8)}</small>
              {job.legacyHidden&&<small className="muted block">Sebelumnya disembunyikan</small>}
            </div>
          </div></td>
          <td>{timeLabel(job.created)}</td>
          <td>{job.completed} / {job.total} PDF{!ended(job.status)&&<div className="job-progress"><span style={{width:`${job.completed/job.total*100}%`}}/></div>}</td>
          <td><StatusBadge status={job.status}/></td>
          <td><div className="row-actions">
            <Button variant="ghost" onClick={()=>p.openJob(job.id)}>Detail</Button>
            {job.canDelete&&<button className="icon-button danger-icon" disabled={!ended(job.status)} aria-label={`Hapus riwayat ${job.id.slice(0,8)}`} title={ended(job.status)?'Hapus proses beserta hasilnya':'Tunggu proses selesai sebelum menghapus riwayat'} onClick={()=>setDeleting([job.id])}><Trash2 size={15}/></button>}
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {deleting&&<HistoryDeleteDialog ids={deleting} close={()=>setDeleting(null)} done={onDeleted}/>}
  </>;
}

function HistoryDeleteDialog({ids,close,done}:{ids:string[];close:()=>void;done:(result:DeleteResult)=>Promise<void>}) {
  const [plan,setPlan]=useState<DeletePlan|null>(null),[error,setError]=useState(''),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    post<DeletePlan>('/jobs/history-preview',{ids}).then(result=>{if(active)setPlan(result);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[ids]);
  async function remove() {
    if(!checked||!plan?.canDelete)return;
    setBusy(true);
    try {
      const result=await api<DeleteResult>('/jobs/history',{method:'DELETE',body:JSON.stringify({ids,planHash:plan.planHash,confirmed:true})});
      await done(result);
    }catch(error){setError((error as Error).message);setChecked(false);}
    finally{setBusy(false);}
  }

  return <Modal title="Hapus riwayat proses?" description="Proses dan file hasil PDF serta Excel akan dihapus dari ruang kerja." onClose={()=>{if(!busy)close();}} footer={<>
    <Button variant="secondary" disabled={busy} onClick={close}>Batal</Button>
    <Button variant="danger" loading={busy} disabled={!checked||!plan?.canDelete||!!error} onClick={remove}><Trash2 size={14}/> Hapus {plan?.count??''} riwayat</Button>
  </>}>
    {!plan&&!error&&<div className="delete-loading"><LoaderCircle className="spin" size={20}/> Memeriksa status proses…</div>}
    {error&&<div className="callout warning" role="alert"><AlertTriangle size={18}/><p>{error}</p></div>}
    {plan&&<>
      <div className="delete-summary"><div className="delete-symbol"><FileText size={24}/></div><div><h3>{plan.count} riwayat proses</h3><p>Data pekerjaan dari impor tetap tersedia.</p></div></div>
      <div className="callout"><p>{plan.message}</p></div>
      <div className="delete-records">{plan.jobs.map(job=><div key={job.id}><div><strong>Proses #{job.id.slice(0,8)}</strong><span>{timeLabel(job.created)} · {job.completed}/{job.total} PDF</span></div><StatusBadge status={job.status}/></div>)}</div>
      {plan.count>plan.jobs.length&&<p className="delete-note">dan {plan.count-plan.jobs.length} proses lainnya.</p>}
      {plan.canDelete&&<label className="checkbox-label"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/><span>Hapus permanen {plan.count} proses beserta file hasilnya dan lepas nomor surat terkait.</span></label>}
    </>}
  </Modal>;
}
