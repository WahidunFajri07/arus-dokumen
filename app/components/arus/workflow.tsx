'use client';
import {useState,useEffect,useCallback} from 'react';
import {ArrowRight,ArrowLeft,Check,CheckCheck,Plus,Upload,FileSpreadsheet,Trash2,Settings2,Download,ShieldCheck,AlertTriangle,LoaderCircle,ChevronLeft,ChevronRight,Search,FileText,RefreshCw} from 'lucide-react';
import {Button,Badge,Field,PDFPreview,StatusBadge,Empty,Modal,previewUrl} from './ui';
import {api,post,hasRole,toJobView,timeLabel} from '../../shared/client';
import type {Workspace,JobView} from '../../shared/client';
import type {User,WorkView,Mode} from '../../shared/domain';
import {formatVolume,kinds,MAX_BATCH_RECORDS,text,workLabel} from '../../shared/domain';
import {issueGroup,nextTask,openIssues,type IssueGroup} from '../../shared/workflow';
import type {DeleteTarget} from './delete-import';
import {ProcessTemplates} from './process-templates';
import {ZipDownload} from './zip-download';
import {SetupSummary} from './setup-summary';
import {CorrectionList,type CorrectionFilter} from './correction-list';
import {assetConfirmationProblems} from '../../shared/asset-scope';
import {formatAssetVolume} from '../../shared/volume-display';
import {signerFields} from '../../shared/document-fields';

import {CIRI_FIX,allowsNoInstalledAssets,usesCiriSource} from '../../shared/ciri-fix';

export type MasterTarget={type:'profile';ulp:string}|{type:'template';kind:'pt'|'stop'};
type Props={data:Workspace;user:User;mode:Mode;setMode:(m:Mode)=>void;batch:string;setBatch:(id:string)=>void;selected:Set<string>;setSelected:(ids:Set<string>)=>void;upload:()=>void;sample:()=>void;busy:boolean;edit:(id:string,tab?:string)=>void;bulk:()=>void;number:()=>void;remove:(target:DeleteTarget)=>void;setup:(target:MasterTarget)=>void;history:()=>void;newProcess:()=>void;refresh:()=>Promise<void>;notify:(text:string,error?:boolean)=>void};
const checklist:readonly {group:IssueGroup;title:string;description:string;action:string}[]=[
  {group:'setup',title:'Profil dan template',description:'Identitas ULP, satuan, dan template yang dipilih.',action:'Atur profil / template'},
  {group:'surat',title:'Data surat',description:'Tanggal BA, nomor, SPK, dan jabatan penanda tangan.',action:'Lengkapi data surat'},
  {group:'assets',title:'Rincian aktiva',description:'Periksa rincian aktiva dan konfirmasi daftar terpasang.',action:'Periksa aktiva'},
  {group:'source',title:'Catatan pekerjaan',description:'Periksa WO berulang dan status pekerjaan khusus.',action:'Periksa catatan'},
];
export function DocumentWorkflow(p:Props&{visiblePage:boolean}) {
  const {data,user,selected,batch,mode}=p;
  const [step,setStep]=useState(batch?2:1),[search,setSearch]=useState(''),[ulp,setUlp]=useState(''),[page,setPage]=useState(1),[active,setActive]=useState(''),[kind,setKind]=useState<'pt'|'stop'>('pt'),[busy,setBusy]=useState(false),[proofChecked,setProofChecked]=useState(false),[jobId,setJobId]=useState(''),[complete,setComplete]=useState(false),[assetReview,setAssetReview]=useState(false);
  const [templatePending,setTemplatePending]=useState(false);
  const [correctionFilter,setCorrectionFilter]=useState<CorrectionFilter|null>(null);
  const [resultJob,setResultJob]=useState<JobView|null>(null),[restoring,setRestoring]=useState(true);
  const [previewResults,setPreviewResults]=useState<Record<string,'ready'|'error'>>({});
  const updatePreview=useCallback((url:string,status:'ready'|'error')=>setPreviewResults(results=>
    results[url]===status?results:{...results,[url]:status},
  ),[]);
  const storageKey='arus.activeJob.'+user.id;
  const query=search.trim().toLowerCase();
  const scoped=data.records.filter(w=>!batch||w.batchId===batch),filtered=scoped.filter(w=>(!ulp||w.raw.ulp===ulp)&&(!query||[w.raw.wo,w.raw.customer,w.raw.description].some(v=>String(v).toLowerCase().includes(query))));
  const chosen=scoped.filter(w=>selected.has(w.id)),approved=chosen.filter(w=>w.status==='approved'),ready=chosen.filter(w=>w.status==='ready'),submitted=chosen.filter(w=>w.status==='submitted');
  const ciriNumbers=chosen.length>0&&chosen.every(w=>kinds(mode).every(kind=>usesCiriSource(w,kind)));
  const activeWork=chosen.find(w=>w.id===active)||chosen[0],lastPage=Math.max(1,Math.ceil(filtered.length/10)),safePage=Math.min(page,lastPage),visible=filtered.slice((safePage-1)*10,safePage*10);
  const activeKind=mode==='paket'?kind:mode;
  const preview=activeWork&&previewUrl(activeWork.id,activeWork.revision,mode,activeKind);
  const pendingPreviews=submitted.flatMap(work=>kinds(mode).map(kind=>({work,kind,status:previewResults[previewUrl(work.id,work.revision,mode,kind)]})));
  const failedPreview=pendingPreviews.find(item=>item.status==='error');
  const previewBlocked=!!failedPreview||(activeWork?.status==='submitted'&&!!preview&&previewResults[preview]!=='ready');
  const selectedOnPage=visible.filter(w=>selected.has(w.id)).length;
  const selectedInResults=filtered.filter(w=>selected.has(w.id)).length;
  const selectedOutsideResults=chosen.length-selectedInResults;
  const allOnPage=visible.length>0&&selectedOnPage===visible.length;
  const allInResults=filtered.length>0&&selectedInResults===filtered.length;
  const selectionLimit=MAX_BATCH_RECORDS.toLocaleString('id-ID');
  const resultsExceedLimit=!allInResults&&selectedOutsideResults+filtered.length>MAX_BATCH_RECORDS;
  const canEdit=hasRole(user,'operator'),isAdmin=hasRole(user,'admin'),canDelete=canEdit||isAdmin,canReview=hasRole(user,'reviewer');
  const currentBatch=data.batches.find(b=>b.id===batch)||(data.batches.length===1?data.batches[0]:undefined);
  const correctionScope=chosen.length?chosen:scoped;
  const corrections=correctionScope.map(work=>({work,issues:openIssues(work)})).filter(({issues})=>issues.length);
  const counts=Object.fromEntries(checklist.map(({group})=>[group,corrections.filter(({issues})=>issues.some(issue=>issueGroup(issue)===group)).length]));
  const allClear=chosen.length>0&&chosen.every(w=>!openIssues(w).length);
  const templateLabel=(k:'pt'|'stop',w:WorkView)=>{const id=w.templateSelection?.[k]||data.templates.find(t=>t.kind===k)?.id,t=(data.templateOptions||data.templates).find(t=>t.id===id);return t&&!t.deleted?t.title+' (v'+t.version+')':'Template tidak tersedia';};
  const liveJob=data.jobs.find(j=>j.id===jobId),job=liveJob??resultJob;
  useEffect(()=>{let active=true;let saved:string|null=null;try{saved=sessionStorage.getItem(storageKey);}catch{}if(!saved){setRestoring(false);return;}api('/jobs/'+saved).then(raw=>{if(!active)return;const current=toJobView(raw);setJobId(current.id);setResultJob(current);setStep(4);p.setMode(current.mode as Mode);}).catch(()=>{try{sessionStorage.removeItem(storageKey);}catch{}}).finally(()=>{if(active)setRestoring(false);});return()=>{active=false;};},[storageKey]);
  useEffect(()=>{if(liveJob)setResultJob(liveJob);},[liveJob]);
  useEffect(()=>{if(job&&['succeeded','failed','partial_failed'].includes(job.status)&&selected.size)p.setSelected(new Set());},[job?.id,job?.status]);
  useEffect(()=>{if(batch)setStep(2);setSearch('');setUlp('');setPage(1);},[batch]);
  useEffect(()=>{setPage(1);},[search,ulp]);
  useEffect(()=>{setProofChecked(false);},[chosen.map(w=>w.id+':'+w.revision+':'+w.status).join('|'),mode]);
  useEffect(()=>{if(previewBlocked)setProofChecked(false);},[previewBlocked]);
  useEffect(()=>{if(!p.visiblePage){setAssetReview(false);setComplete(false);}},[p.visiblePage]);
  const move=(next:number)=>{if(next>=3&&templatePending){p.notify('Terapkan pilihan template sebelum memeriksa surat.',true);return;}setStep(next);window.scrollTo({top:0,behavior:'smooth'});};
  const changeSelection=(works:WorkView[],checked:boolean)=>{
    const next=new Set(chosen.map(w=>w.id));
    for(const {id} of works){if(checked)next.add(id);else next.delete(id);}
    if(next.size>MAX_BATCH_RECORDS){p.notify(`Satu proses dapat memuat maksimal ${selectionLimit} pekerjaan.`,true);return;}
    p.setSelected(next);
  };
  const run=async(fn:()=>Promise<void>)=>{setBusy(true);try{await fn();}catch(e){p.notify((e as Error).message,true);}finally{await p.refresh().catch(e=>p.notify(e.message,true));setBusy(false);}};
  const transition=(action:'submit'|'approve',works:WorkView[])=>run(async()=>{
    let done=0;
    try{for(const w of works){await post(`/records/${w.id}/${action}`,{mode,revision:w.revision});done++;}}
    catch(e){throw new Error(`${done} dari ${works.length} pekerjaan ${action==='submit'?'diajukan':'disetujui'}. ${(e as Error).message}`);}
    p.notify(`${done} pekerjaan ${action==='submit'?'diajukan. Berikutnya Pemeriksa menyetujui isi surat.':'disetujui. Lanjutkan ke Penerbitan.'}`);
  });
  const publish=()=>run(async()=>{const result=await post('/jobs',{ids:chosen.map(w=>w.id),mode});setJobId(result.id);setResultJob(toJobView(result));try{sessionStorage.setItem(storageKey,result.id);}catch{}p.notify('PDF dan Excel sedang dibuat. Hasil akan muncul di halaman ini.');});
  const showCorrections=(filter:CorrectionFilter)=>{
    setCorrectionFilter(filter);
    requestAnimationFrame(()=>document.getElementById('workflow-corrections')?.scrollIntoView({block:'start',behavior:'smooth'}));
  };
  if(restoring)return <div className="workflow-resume" role="status"><LoaderCircle className="spin" size={22}/> Membuka ruang proses Anda…</div>;
  if(job&&['succeeded','failed','partial_failed'].includes(job.status))return <ProcessResult job={job} newProcess={p.newProcess} history={p.history}/>;
  return <>
    <div className="page-title"><h1>Buat berita acara</h1>{step===2&&canEdit&&<Button variant="secondary" disabled={p.busy} onClick={p.upload}><Upload size={16}/> Unggah file baru</Button>}</div>
    <nav className="workflow-steps" aria-label="Langkah pembuatan dokumen">{['Pilih data','Lengkapi isian','Periksa surat','Penerbitan'].map((label,i)=><button key={label} aria-current={step===i+1?'step':undefined} disabled={(i===1&&!data.records.length)||(i>=2&&(!chosen.length||templatePending))||(i===3&&approved.length!==chosen.length&&!jobId)} className={step===i+1?'current':step>i+1?'completed':''} onClick={()=>move(i+1)}><span>{step>i+1?<Check size={15}/>:i+1}</span><div><strong>{label}</strong><small>{['Unggah atau gunakan impor yang ada','Isi yang belum tersedia di Excel','Pratinjau dan persetujuan','Unduh hasil dokumen'][i]}</small></div></button>)}</nav>
    {step===1&&<><div className="workflow-intro"><span>LANGKAH 1 DARI 4</span><h2>Mulai dengan data pekerjaan.</h2><p>Pilih satu impor yang sudah ada atau unggah file Excel baru.</p></div><div className="workflow-start"><section className="panel workflow-upload"><FileSpreadsheet size={35}/><h3>Unggah file Excel</h3><p>Gunakan .xlsx atau .xls, maksimal 20 MB. Aplikasi memeriksa sheet dan kolom sebelum memasukkan data.</p><Button disabled={!canEdit||p.busy} onClick={p.upload}><Upload size={16}/> Pilih file Excel</Button>{data.sampleAvailable&&<button className="text-button" disabled={!canEdit||p.busy} onClick={p.sample}>Gunakan file contoh <ArrowRight size={14}/></button>}</section><section className="panel"><div className="panel-heading"><div><h3>Lanjutkan impor sebelumnya</h3><p>Pilih nama file untuk membuka pekerjaannya.</p></div></div>{!data.batches.length?<Empty title="Belum ada data" description="Unggah file pertama untuk memulai."/>:<div className="workflow-batches">{data.batches.map(b=><button key={b.id} onClick={()=>{p.setBatch(b.id);p.setSelected(new Set());move(2);}}><FileSpreadsheet size={22}/><div><strong>{b.name}</strong><span>{data.records.filter(w=>w.batchId===b.id).length} pekerjaan · {b.sheet}</span></div><ArrowRight size={16}/></button>)}</div>}</section></div><div className="panel workflow-document-options"><Field label="Dokumen yang akan dibuat"><select value={mode} onChange={e=>p.setMode(e.target.value as Mode)}><option value="paket">Paket lengkap: Pemasukan Tegangan + BA STOP</option><option value="pt">Hanya BA Pemasukan Tegangan</option><option value="stop">Hanya BA STOP</option></select></Field><p>Paket lengkap menghasilkan dua PDF untuk setiap pekerjaan.</p></div></>}
    {step===2&&<>
      <div className="workflow-intro"><h2>Lengkapi isian pekerjaan</h2><p>Pilih pekerjaan lalu periksa kebutuhan template dan data yang harus dilengkapi.</p></div>
      <div className="file-summary">
        <div className="excel-icon"><FileSpreadsheet size={22}/></div>
        <div><strong>{currentBatch?.name||'Semua batch pekerjaan'}</strong><p>{scoped.length} kandidat · Data asli dipertahankan</p></div>
        <div className="file-summary-right">
          {canEdit&&currentBatch&&scoped.some(w=>w.sourceFormat!==CIRI_FIX)&&<Button variant="secondary" onClick={()=>setComplete(true)}>Ambil isian dari Excel</Button>}
          <details className="workflow-menu">
            <summary>Kelola impor</summary>
            <div>
              <a href={`/api/reports/validation?mode=${mode}`}><Download size={14}/> Laporan validasi</a>
              {canDelete&&<button className="danger-action" disabled={!currentBatch} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');if(currentBatch)p.remove({type:'batch',batchId:currentBatch.id});}}><Trash2 size={14}/> Hapus batch</button>}
              {isAdmin&&<button className="danger-action" disabled={!data.records.length} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');p.remove({type:'all'});}}><Trash2 size={14}/> Hapus semua data impor</button>}
            </div>
          </details>
        </div>
      </div>
      <div className="workflow-data-layout">
        <section className="panel">
          <div className="panel-heading"><h3>Data pekerjaan <span className="count-chip">{filtered.length}</span></h3></div>
          <div className="workflow-batch-select"><Field label="Batch data"><select value={batch} onChange={e=>{p.setBatch(e.target.value);p.setSelected(new Set());}}><option value="">Semua batch</option>{data.batches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></Field></div>
          <div className="table-filters">
            <div className="search-input"><Search size={16}/><input aria-label="Cari pekerjaan" placeholder="Cari WO atau pelanggan…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
            <select aria-label="Filter ULP" value={ulp} onChange={e=>setUlp(e.target.value)}><option value="">Semua ULP</option>{data.profiles.map(profile=><option key={profile.id}>{profile.ulp}</option>)}</select>
          </div>
          <div className="work-selection">
            <div className="work-selection-status" aria-live="polite">
              <span>{selectedInResults} dari {filtered.length} hasil dipilih</span>
              {selectedOutsideResults>0&&<span>{selectedOutsideResults} pilihan di luar hasil filter</span>}
              {resultsExceedLimit&&<small>Maksimal {selectionLimit} pekerjaan per proses. Persempit filter atau kosongkan pilihan lain.</small>}
            </div>
            <div className="work-selection-actions">
              <Button variant="secondary" disabled={!filtered.length||resultsExceedLimit} onClick={()=>changeSelection(filtered,!allInResults)}>{allInResults?'Lepas pilihan hasil':'Pilih semua hasil'} ({filtered.length})</Button>
              {chosen.length>0&&<Button variant="ghost" onClick={()=>p.setSelected(new Set())}>Kosongkan pilihan</Button>}
            </div>
          </div>
          <div className="table-scroll"><table className="work-table">
            <thead><tr>
              <th className="checkbox-cell"><input type="checkbox" aria-label="Pilih semua pada halaman" title="Pilih atau lepas pilihan pada halaman ini" checked={allOnPage} disabled={!visible.length} ref={input=>{if(input)input.indeterminate=selectedOnPage>0&&!allOnPage;}} onChange={e=>changeSelection(visible,e.target.checked)}/></th>
              <th scope="col" className="work-data-number">No. data</th><th scope="col"><span className="work-desktop-details">NO. WO</span><span className="work-mobile-details">PEKERJAAN</span></th><th scope="col" className="work-customer-cell">PELANGGAN / PEKERJAAN</th><th scope="col" className="work-task-cell">LANGKAH BERIKUTNYA</th><th scope="col"><span className="visually-hidden">Tindakan</span></th>
            </tr></thead>
            <tbody>{visible.map(w=>{
              const task=nextTask(w),needsWork=openIssues(w).length>0;
              const action=needsWork&&canEdit?'Lengkapi':'Detail';
              const dataNumber=text((w.sourceRaw??w.raw).sequence);
              const open=()=>p.edit(w.id,task.tab);
              return <tr key={w.id}>
                <td className="checkbox-cell"><input type="checkbox" aria-label={`Pilih WO ${w.raw.wo} baris ${w.sourceRow}`} checked={selected.has(w.id)} onChange={e=>changeSelection([w],e.target.checked)}/></td>
                <td className="work-data-number">{dataNumber||'—'}</td>
                <td className="work-primary-cell">
                  <button className="wo-button" onClick={open}>{w.raw.wo}</button>
                  <small className="muted block">{w.raw.ulp}{dataNumber&&<span className="work-mobile-details work-mobile-number">No. data {dataNumber}</span>}</small>
                  <div className="work-mobile-details">
                    <strong>{workLabel(w)}</strong>
                    <div className="work-mobile-status"><StatusBadge status={w.status}/></div>
                  </div>
                </td>
                <td className="work-customer-cell"><strong className="truncate customer-name">{workLabel(w)}</strong><small className="muted block truncate">{w.raw.description}</small></td>
                <td className="work-task-cell"><span className={'workflow-task '+(needsWork?'':'done')}>{task.label}</span></td>
                <td><div className="row-actions"><button className="text-button" aria-label={`${action} WO ${w.raw.wo} baris ${w.sourceRow}`} onClick={open}>{action}</button>{canDelete&&<button className="icon-button danger-icon" aria-label={`Hapus WO ${w.raw.wo} baris ${w.sourceRow}`} onClick={()=>p.remove({type:'records',ids:[w.id]})}><Trash2 size={14}/></button>}</div></td>
              </tr>;
            })}</tbody>
          </table></div>
          {!visible.length&&<Empty title="Pekerjaan tidak ditemukan" description="Ubah pencarian atau pilih batch lainnya."/>}
          <div className="table-pagination"><span>{filtered.length?`${(safePage-1)*10+1}–${Math.min(safePage*10,filtered.length)}`:'0'} dari {filtered.length} pekerjaan</span><div><button className="icon-button" aria-label="Halaman tabel sebelumnya" disabled={safePage<=1} onClick={()=>setPage(safePage-1)}><ChevronLeft size={16}/></button><span>{safePage} / {lastPage}</span><button className="icon-button" aria-label="Halaman tabel berikutnya" disabled={safePage>=lastPage} onClick={()=>setPage(safePage+1)}><ChevronRight size={16}/></button></div></div>
        </section>
      <aside className="workflow-checklist panel">
        <div className="panel-heading"><div><h3>Yang perlu diselesaikan</h3><p>Untuk {correctionScope.length} pekerjaan{chosen.length?' terpilih':' dalam daftar impor'}</p></div></div>
        {checklist.map((item,i)=>{
          const count=counts[item.group],done=correctionScope.length>0&&!count;
          return <div className="workflow-check-item" key={item.group}><span className={done?'done':''}>{done?<Check size={15}/>:i+1}</span><div><strong>{item.title}</strong><p>{item.description}</p>{count>0?<><small>{count} pekerjaan memerlukan perhatian</small><button className="text-button" onClick={()=>showCorrections(item.group)}>{item.action} <ArrowRight size={13}/></button></>:done&&<small className="workflow-done-label">Sudah lengkap</small>}</div></div>;
        })}
        {(corrections.length>0||(chosen.length>0&&canEdit))&&<div className="workflow-check-actions">
          {corrections.length>0&&<Button variant="secondary" onClick={()=>showCorrections('all')}>Lihat semua perbaikan</Button>}
          {chosen.length>0&&canEdit&&<>{counts.assets>0&&<Button variant="secondary" onClick={()=>setAssetReview(true)}>Periksa semua aktiva terpilih</Button>}<button className="text-button" onClick={p.bulk}>Isi data yang sama sekaligus</button></>}
        </div>}
      </aside></div>
      {correctionFilter&&<CorrectionList entries={corrections} records={data.records} batches={data.batches} mode={mode} filter={correctionFilter} setFilter={setCorrectionFilter} close={()=>setCorrectionFilter(null)} edit={p.edit} setup={p.setup} canSetup={isAdmin}/>}
      <ProcessTemplates pending={setTemplatePending} options={data.templateOptions||data.templates} defaults={data.templates} works={chosen} previewWorks={scoped} mode={mode} canEdit={canEdit} refresh={p.refresh} notify={p.notify}/>
      <SetupSummary works={scoped} canSetup={isAdmin} setup={p.setup}/>
      <div className="workflow-footer selection-footer">
        <Button variant="ghost" onClick={()=>move(1)}><ArrowLeft size={15}/> Pilih data lain</Button>
        <div>
          <span>{templatePending?'Terapkan pilihan template untuk melanjutkan':chosen.length?`${chosen.length} pekerjaan dipilih`:'Pilih minimal satu pekerjaan untuk melanjutkan'}</span>
          {ciriNumbers?<span>Nomor BA dari Excel</span>:chosen.length>0&&canEdit&&<Button variant="secondary" onClick={p.number}>Atur nomor surat</Button>}
          {chosen.length>0&&canDelete&&<Button variant="secondary" className="danger-action" onClick={()=>p.remove({type:'records',ids:chosen.map(w=>w.id)})}><Trash2 size={15}/> Hapus terpilih</Button>}
          <Button disabled={!chosen.length||templatePending} onClick={()=>move(3)}>Lanjut: periksa surat <ArrowRight size={16}/></Button>
        </div>
      </div>
    </>}
    {step===3&&<>
      <div className="workflow-intro">
        <h2>Periksa surat sebelum diterbitkan.</h2>
        <p>{mode==='paket'?'Periksa kedua surat untuk setiap pekerjaan.':'Periksa surat untuk setiap pekerjaan.'} Isi yang berubah perlu diperiksa dan disetujui kembali.</p>
      </div>
      {!allClear&&<div className="callout warning"><AlertTriangle size={19}/><div><strong>Masih ada data yang perlu dilengkapi.</strong><p>Anda dapat melihat draf. Persetujuan dan penerbitan menunggu seluruh isian selesai.</p><button className="text-button" onClick={()=>move(2)}>Kembali ke bagian yang belum lengkap <ArrowRight size={13}/></button></div></div>}
      <div className="workflow-proof-layout">
        <div>
          <Field label="Pekerjaan yang diperiksa"><select value={activeWork?.id??''} onChange={e=>setActive(e.target.value)}>{chosen.map(w=><option key={w.id} value={w.id}>{w.raw.wo} · {workLabel(w)}</option>)}</select></Field>
          {p.visiblePage&&preview&&<PDFPreview url={preview} kind={activeKind} mode={mode} onKindChange={setKind} onResult={updatePreview} onRefresh={p.refresh}/>}
        </div>
        <aside className="panel workflow-proof-summary">
          <div className="panel-heading"><div><h3>Ringkasan pemeriksaan</h3><p>{chosen.length} pekerjaan · {chosen.length*kinds(mode).length} PDF</p></div></div>
          {activeWork&&<dl>
            <dt>Pelanggan</dt><dd>{workLabel(activeWork)}</dd>
            {mode!=='stop'&&<><dt>Nomor pemasukan tegangan</dt><dd>{activeWork.supplement.numberPT||'Belum diisi'}</dd></>}
            {mode!=='pt'&&<><dt>Nomor BA STOP</dt><dd>{activeWork.supplement.numberSTOP||'Belum diisi'}</dd></>}
            {mode!=='stop'&&<><dt>Template Pemasukan Tegangan</dt><dd>{templateLabel('pt',activeWork)}</dd></>}
            {mode!=='pt'&&<><dt>Template BA STOP</dt><dd>{templateLabel('stop',activeWork)}</dd></>}
            <dt>Nama penanda tangan</dt><dd>{signerFields(mode).map(field=>text(activeWork.supplement[field])).filter(Boolean).join(' · ')||'Opsional'}</dd>
            <dt>Status pekerjaan ini</dt><dd><StatusBadge status={activeWork.status}/></dd>
          </dl>}
          <div className="workflow-approval-counts"><span>{ready.length} siap diajukan</span><span>{submitted.length} menunggu Pemeriksa</span><span>{approved.length} disetujui</span></div>
          {activeWork&&<Button variant="secondary" onClick={()=>p.edit(activeWork.id,'surat')}>{canEdit?'Ubah isian surat':'Lihat data surat'}</Button>}
          {allClear&&submitted.length>0&&canReview&&<>
            <div className="workflow-preview-progress">
              <p aria-live="polite">{pendingPreviews.filter(item=>item.status==='ready').length} dari {pendingPreviews.length} surat yang menunggu persetujuan sudah tampil di pratinjau.</p>
              {failedPreview&&<button className="text-button" onClick={()=>{setActive(failedPreview.work.id);setKind(failedPreview.kind);document.querySelector('.preview-panel')?.scrollIntoView({block:'start'});}}>Lihat pratinjau gagal · WO {failedPreview.work.raw.wo} · {failedPreview.kind==='pt'?'Pemasukan Tegangan':'BA STOP'}</button>}
            </div>
            <label className="checkbox-label"><input type="checkbox" disabled={previewBlocked} checked={proofChecked} onChange={e=>setProofChecked(e.target.checked)}/><span>Saya telah memeriksa isi surat untuk {submitted.length} pekerjaan yang menunggu persetujuan.</span></label>
          </>}
        </aside>
      </div>
      <div className="workflow-footer">
        <Button variant="secondary" onClick={()=>move(2)}><ArrowLeft size={15}/> Kembali: lengkapi isian</Button>
        <div>
          {!allClear?<Button onClick={()=>move(2)}>Selesaikan data terlebih dahulu <ArrowRight size={15}/></Button>
          :ready.length>0?(canEdit?<Button loading={busy} onClick={()=>transition('submit',ready)}>Ajukan {ready.length} pekerjaan <ArrowRight size={15}/></Button>:<span>Menunggu Operator mengajukan pekerjaan.</span>)
          :submitted.length>0?(canReview?<Button loading={busy} disabled={!proofChecked||previewBlocked} onClick={()=>transition('approve',submitted)}><ShieldCheck size={16}/> Setujui {submitted.length} pekerjaan</Button>:<span>Menunggu persetujuan Pemeriksa.</span>)
          :<Button disabled={!chosen.length||approved.length!==chosen.length} onClick={()=>move(4)}>Lanjut: penerbitan <ArrowRight size={16}/></Button>}
        </div>
      </div>
    </>}
    {step===4&&<><div className="workflow-intro"><span>LANGKAH 4 DARI 4</span><h2>{job?.status==='succeeded'?'Dokumen selesai.':job?'Dokumen Anda sedang disiapkan.':'Siap menerbitkan berita acara.'}</h2><p>{job?'Progres dan hasil unduhan tersedia di sini. Anda juga dapat membukanya kembali di Riwayat dokumen.':'Nomor surat dikunci ketika proses dimulai. Setiap pekerjaan menghasilkan PDF dan satu formulir Excel.'}</p></div><section className="panel workflow-final"><div className="generation-summary"><div><span>Pekerjaan disetujui</span><strong>{job?job.items.length:approved.length}</strong></div><div><span>Surat per pekerjaan</span><strong>{(job?.mode??mode)==='paket'?2:1}</strong></div><div><span>Total PDF</span><strong>{job?job.total:chosen.length*(mode==='paket'?2:1)}</strong></div></div>{!job?<><div className="callout success"><ShieldCheck size={20}/><p>Seluruh pekerjaan terpilih harus disetujui sebelum proses dimulai.</p></div><div className="generation-records">{chosen.map(w=><div key={w.id}><span>{w.raw.wo} · {workLabel(w)}</span><StatusBadge status={w.status}/></div>)}</div></>:<div className="workflow-job"><StatusBadge status={job.status}/><h3>{job.completed} dari {job.total} PDF tersedia</h3><div className="workflow-progress"><span style={{width:`${job.total?job.completed/job.total*100:0}%`}}/></div><p>{job.status==='succeeded'?'Seluruh paket selesai. Unduh PDF dan Excel dalam satu ZIP.':['queued','running'].includes(job.status)?'Proses tetap berjalan saat halaman dimuat ulang. Riwayat menyimpan hasilnya.':'Sebagian dokumen gagal. Lihat detail di Riwayat untuk alasan dan pengulangan.'}</p>{job.items.some(item=>item.status==='succeeded')&&!['queued','running'].includes(job.status)&&<ZipDownload jobId={job.id} label={job.status==='succeeded'?'Unduh hasil (.zip)':'Unduh paket yang berhasil'}/>}</div>}</section><div className="workflow-footer"><Button variant="secondary" disabled={!!job&&['queued','running'].includes(job.status)} onClick={()=>job?p.history():move(3)}>{job?'Buka riwayat dokumen':'Kembali: periksa surat'}</Button>{!job&&<Button loading={busy} disabled={!chosen.length||approved.length!==chosen.length||!canReview} onClick={publish}><FileText size={16}/> Terbitkan {chosen.length*(mode==='paket'?2:1)} surat</Button>}</div></>}
    {p.visiblePage&&complete&&currentBatch&&<CompleteImportDialog batchId={currentBatch.id} close={()=>setComplete(false)} refresh={p.refresh} notify={p.notify}/>}
    {p.visiblePage&&assetReview&&<AssetReview works={chosen} mode={mode} close={()=>setAssetReview(false)} edit={id=>{setAssetReview(false);p.edit(id,'assets');}} refresh={p.refresh} notify={p.notify}/>}
  </>;
}
function ProcessResult({job,newProcess,history}:{job:JobView;newProcess:()=>void;history:()=>void}) {
  const success=job.status==='succeeded',completePackages=job.items.filter(item=>item.status==='succeeded').length;
  return <div className="process-result"><div className="process-result-heading"><div className="eyebrow">HASIL PROSES</div><h1>{success?'Berita acara selesai dibuat.':'Proses berakhir dengan kendala.'}</h1><p>{success?'Hasil sudah tersimpan. Unduh dokumennya atau mulai proses berikutnya.':'Hasil yang berhasil tetap tersimpan. Buka riwayat untuk melihat kendala dan mengulang bagian yang gagal.'}</p></div><section className={'panel process-result-card '+(success?'success':'partial')}><div className="process-result-symbol">{success?<CheckCheck size={38}/>:<AlertTriangle size={38}/>}</div><StatusBadge status={job.status}/><h2>{job.completed} PDF dari {job.items.length} pekerjaan</h2><p>Proses #{job.id.slice(0,8)} · {timeLabel(job.created)}</p><div className="process-result-counts"><div><span>Paket lengkap</span><strong>{completePackages}</strong></div><div><span>PDF tersedia</span><strong>{job.completed}/{job.total}</strong></div><div><span>Perlu diulang</span><strong>{job.items.filter(item=>item.status==='failed').length}</strong></div></div><div className="process-result-actions"><Button onClick={newProcess}><Plus size={17}/> Buat proses baru</Button>{completePackages>0&&<ZipDownload jobId={job.id} label={success?'Unduh hasil (.zip)':'Unduh paket yang berhasil'} variant="secondary"/>}</div><button className="text-button" onClick={history}>Lihat detail di riwayat dokumen <ArrowRight size={14}/></button></section><div className="process-result-note"><ShieldCheck size={16}/><p>Proses baru dimulai dari langkah pertama dengan pilihan kosong. Dokumen, data impor, dan nomor surat proses sebelumnya tetap tersimpan.</p></div></div>;
}
function AssetReview({works,mode,close,edit,refresh,notify}:{works:WorkView[];mode:Mode;close:()=>void;edit:(id:string)=>void;refresh:()=>Promise<void>;notify:(text:string,error?:boolean)=>void}) {
  const [acknowledged,setAcknowledged]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const checks=works.map(work=>({work,problems:assetConfirmationProblems(work,allowsNoInstalledAssets(work,mode))}));
  const blocked=checks.filter(({problems})=>problems.length);
  const ready=checks.filter(({work,problems})=>!work.assetsConfirmed&&!problems.length).map(({work})=>work);
  const confirmed=works.length-ready.length-blocked.length;
  const readyKey=ready.map(w=>`${w.id}:${w.revision}`).join('|');
  const checked=!!readyKey&&acknowledged===readyKey;
  const confirm=async()=>{
    if(!checked||busy)return;
    setBusy(true);setError('');
    try{
      await post('/records/bulk',{ids:ready.map(w=>w.id),revisions:Object.fromEntries(ready.map(w=>[w.id,w.revision])),supplement:{},assetsConfirmed:true,mode});
      await refresh();close();
      notify(`Aktiva ${ready.length} pekerjaan sudah dikonfirmasi.${blocked.length?` ${blocked.length} pekerjaan masih perlu dilengkapi.`:''}`);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  };
  return <Modal title="Periksa aktiva pekerjaan terpilih" description={`${ready.length} siap dikonfirmasi · ${blocked.length} perlu dilengkapi${confirmed?` · ${confirmed} sudah dikonfirmasi`:''}`} wide onClose={()=>{if(!busy)close();}} footer={<><Button variant="secondary" disabled={busy} onClick={close}>{ready.length?'Batal':'Tutup'}</Button>{ready.length>0&&<Button loading={busy} disabled={!checked} onClick={confirm}>Konfirmasi aktiva {ready.length} pekerjaan</Button>}</>}>
    {error&&<div className="callout warning" role="alert">{error}</div>}
    {blocked.length>0&&<div className="callout warning"><div><strong>Aktiva perlu dilengkapi</strong><ul>
      {blocked.map(({work,problems})=><li key={work.id}>
        <button className="text-button" disabled={busy} onClick={()=>edit(work.id)}>Lengkapi WO {work.raw.wo} · baris {work.sourceRow}</button>
        <p>{problems.map(problem=>problem.message).join(' ')}</p>
      </li>)}
    </ul></div></div>}
    {ready.length>0&&<>
      <label className="checkbox-label"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setAcknowledged(e.target.checked?readyKey:'')}/><span>Saya telah memeriksa jenis, volume, dan rincian aktiva untuk {ready.length} pekerjaan yang siap dikonfirmasi.</span></label>
      <div className="workflow-asset-review">{ready.map(w=><article key={w.id}>
        <header><strong>{w.raw.wo}</strong><span>{workLabel(w)}</span></header>
        {w.assets.filter(a=>a.state==='present').map(a=><div key={a.type}><span>{a.type}</span><strong>{formatAssetVolume(w,a)} {a.unit}{a.transformers?.map(t=>` · ${t.quantity} × ${formatVolume(t.capacity)} kVA`).join('')}{a.detail?' · '+a.detail:''}</strong></div>)}
      </article>)}</div>
    </>}
  </Modal>;
}
function CompleteImportDialog({batchId,close,refresh,notify}:{batchId:string;close:()=>void;refresh:()=>Promise<void>;notify:(s:string,e?:boolean)=>void}) {
  const [plan,setPlan]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;post(`/imports/${batchId}/complete`,{apply:false}).then(p=>{if(active)setPlan(p);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[batchId]);
  return <Modal title="Ambil isian yang sudah ada di Excel" description="Tanggal, nomor, pihak, dan rincian aktiva dicocokkan melalui NO WO." onClose={close} footer={<><Button variant="secondary" onClick={close}>Batal</Button><Button loading={busy} disabled={!plan?.count} onClick={async()=>{setBusy(true);try{const result=await post(`/imports/${batchId}/complete`,{apply:true,planHash:plan.planHash});await refresh();close();notify(`Isian ${result.count} pekerjaan dilengkapi. Berikutnya periksa aktiva dan penandatangan.`);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Lengkapi {plan?.count??0} pekerjaan</Button></>}>{error?<div className="callout warning" role="alert">{error}</div>:!plan?<div className="delete-loading"><LoaderCircle size={20} className="spin"/> Membaca workbook sumber…</div>:<><div className="generation-summary"><div><span>Pekerjaan</span><strong>{plan.count}</strong></div><div><span>Isian surat</span><strong>{plan.fields}</strong></div><div><span>Rincian aktiva</span><strong>{plan.assets}</strong></div></div><p className="small muted">Hanya isian kosong atau nilai awal yang dilengkapi. Koreksi manual, aktiva yang sudah dikonfirmasi, profil organisasi, dan persetujuan resmi tidak diganti otomatis.</p><div className="callout"><p>Sesudah data masuk, periksa rincian aktiva dan nyatakan kelengkapannya. Nama penanda tangan dapat diisi manual saat Pemeriksaan Surat.</p></div>{plan.warnings.map((w:string,i:number)=><p className="small" key={i}>{w}</p>)}{plan.skipped>0&&<p className="small">{plan.skipped} pekerjaan yang sudah terkait penerbitan dilewati.</p>}</>}</Modal>;
}
