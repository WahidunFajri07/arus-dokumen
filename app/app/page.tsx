'use client';
import {lazy,Suspense,useState,useEffect,useRef,useCallback} from 'react';
import {LayoutDashboard,Upload,Layers,History,Settings2,ArrowUpRight,ArrowRight,Plus,FileSpreadsheet,FileText,ChevronRight,Download,MoreHorizontal,Check,AlertTriangle,ShieldCheck,HelpCircle,Bell,LogOut,X,Eye,EyeOff,LoaderCircle,RefreshCw,Building2} from 'lucide-react';
import {Brand,Button,Badge,StatusBadge,Modal,Field,Empty,DocumentArt} from '../components/arus/ui';
import {RecordEditor} from '../components/arus/editor';
import {NumberPlan} from '../components/arus/numbering';
import {DeleteImportDialog,type DeleteTarget} from '../components/arus/delete-import';
import type {MasterTarget} from '../components/arus/workflow';
import {ZipDownload} from '../components/arus/zip-download';
import {api,post,emptyWorkspace,timeLabel,hasRole} from '../shared/client';
import type {Workspace,JobView} from '../shared/client';
import type {User,WorkView,Mode} from '../shared/domain';
import {workStatus} from '../shared/domain';
import {ImportDialog} from '../components/arus/import-dialog';
import {SharedDataDialog} from '../components/arus/shared-data-dialog';
import {keepMobileNavigationAtBottom} from '../components/arus/mobile-keyboard';
const DocumentWorkflow=lazy(()=>import('../components/arus/workflow').then(module=>({default:module.DocumentWorkflow})));
const Masters=lazy(()=>import('../components/arus/masters').then(module=>({default:module.Masters})));
const Settings=lazy(()=>import('../components/arus/masters').then(module=>({default:module.Settings})));
const ProcessHistory=lazy(()=>import('../components/arus/history').then(module=>({default:module.ProcessHistory})));
const NAV=[{key:'home',label:'Ikhtisar',icon:LayoutDashboard},{key:'generate',label:'Unggah & generate',icon:Upload},{key:'masters',label:'Template & master',icon:Layers},{key:'history',label:'Riwayat dokumen',icon:History}];
const ROLE_NAMES:Record<User['roles'][number],string>={admin:'Administrator',operator:'Operator',reviewer:'Pemeriksa'};
const PAGE_NAMES:Record<string,string>={home:'Ikhtisar',generate:'Unggah & generate',masters:'Template & master',history:'Riwayat dokumen',settings:'Pengaturan'};
const MOBILE_NAV=[
  {key:'home',label:'Ikhtisar',icon:LayoutDashboard},
  {key:'generate',label:'Buat BA',icon:FileText},
  {key:'history',label:'Riwayat',icon:History},
];
export default function Home() {
  const [user,setUser]=useState<User|null>(null),[boot,setBoot]=useState(true),[needsSetup,setNeedsSetup]=useState(false),[data,setData]=useState<Workspace>(emptyWorkspace),[page,setPage]=useState('home'),[mode,setMode]=useState<Mode>('paket'),[busy,setBusy]=useState(false),[toast,setToast]=useState<{text:string;error:boolean}|null>(null),[help,setHelp]=useState(false),[activity,setActivity]=useState(false),[moreOpen,setMoreOpen]=useState(false);
  const [batch,setBatch]=useState(''),[selected,setSelected]=useState<Set<string>>(new Set()),[editing,setEditing]=useState<string|null>(null),[inspection,setInspection]=useState<any>(null),[bulk,setBulk]=useState(false),[selectedJob,setSelectedJob]=useState<any>(null);
  const fileInput=useRef<HTMLInputElement>(null),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const [loggingOut,setLoggingOut]=useState(false);
  const [numberPlan,setNumberPlan]=useState(false);
  const [workspaceReady,setWorkspaceReady]=useState(false),[workspaceError,setWorkspaceError]=useState('');
  const [deleteTarget,setDeleteTarget]=useState<DeleteTarget|null>(null);
  const [editingTab,setEditingTab]=useState('surat');
  const [masterTarget,setMasterTarget]=useState<MasterTarget|null>(null);
  const [workflowVersion,setWorkflowVersion]=useState(0);
  const [workflowVisited,setWorkflowVisited]=useState(false);
  const workspaceRequest=useRef(0);
  const notify=useCallback((message:string,error=false)=>{setToast({text:message,error});if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(null),6500);},[]);
  const refresh=useCallback(async()=>{
    const request=++workspaceRequest.current;
    setWorkspaceError('');
    try {
      const workspace=await api<Workspace>(`/workspace?mode=${mode}`,{signal:AbortSignal.timeout(20_000)});
      if(request===workspaceRequest.current){
        setData(workspace);
        setWorkspaceReady(true);
      }
    }catch(error){
      const failure=error instanceof Error&&error.name==='TimeoutError'?new Error('Waktu tunggu untuk memuat data habis.'):error;
      if(request===workspaceRequest.current){
        if((error as {status?:number}).status===401){
          setUser(null);
          setNeedsSetup(false);
          setWorkspaceReady(false);
          setWorkflowVisited(false);
          setBatch('');
          setSelected(new Set());
        }else setWorkspaceError((failure as Error).message);
      }
      throw failure;
    }
  },[mode]);
  useEffect(()=>{api('/auth/session',{signal:AbortSignal.timeout(20_000)}).then(session=>{setUser(session.user);setNeedsSetup(session.needsSetup);}).catch(()=>notify('Sesi belum dapat diperiksa. Coba masuk kembali.',true)).finally(()=>setBoot(false));},[]);
  useEffect(()=>{if(user)refresh().catch(e=>notify(e.message,true));},[user,refresh]);
  const running=data.jobs.some(j=>['queued','running'].includes(j.status));
  useEffect(()=>{if(!running)return;const timer=setInterval(()=>refresh().catch(()=>{}),1800);return()=>clearInterval(timer);},[running,refresh]);
  useEffect(()=>{
    const readPage=()=>{
      const target=location.hash.slice(1);
      setPage(Object.hasOwn(PAGE_NAMES,target)?target:'home');
      setMoreOpen(false);
    };
    readPage();
    window.addEventListener('hashchange',readPage);
    return()=>window.removeEventListener('hashchange',readPage);
  },[]);
  useEffect(()=>{
    if(page==='generate')setWorkflowVisited(true);
    window.scrollTo(0,0);
  },[page]);
  const navigate=(next:string)=>{
    setMoreOpen(false);
    setPage(next);
    if(location.hash!=='#'+next)location.hash=next;
  };
  const resetProcess=()=>{if(user)try{sessionStorage.removeItem('arus.activeJob.'+user.id);}catch{}setSelected(new Set());setBatch('');setMode('paket');setMasterTarget(null);setWorkflowVersion(v=>v+1);};
  const startNewProcess=()=>{resetProcess();navigate('generate');};
  const openBatch=(id:string)=>{startNewProcess();setMode(mode);setBatch(id);};
  const historyDeleted=(result:{ids:string[];resetRecords:string[]})=>{
    let activeJob:string|null=null;
    try{activeJob=user?sessionStorage.getItem('arus.activeJob.'+user.id):null;}catch{}
    if(activeJob&&result.ids.includes(activeJob))resetProcess();
    setSelectedJob((old:any)=>old&&result.ids.includes(old.id)?null:old);
    setData(old=>{
      const jobs=old.jobs.filter(job=>!result.ids.includes(job.id));
      const reset=new Set(result.resetRecords);
      const records=old.records.map(record=>{
        if(!reset.has(record.id))return record;
        const cleared={...record,submitted:false,approval:null,revision:record.revision+1};
        return {...cleared,status:workStatus(cleared,cleared.issues)};
      });
      return {...old,jobs,records,metrics:{generatedPDFs:jobs.reduce((sum,job)=>sum+job.completed,0)}};
    });
  };
  const act=async(fn:()=>Promise<any>,message?:string)=>{setBusy(true);try{const result=await fn();await refresh();if(message)notify(message);return result;}catch(e){notify((e as Error).message,true);return null;}finally{setBusy(false);}};
  const importSample=async()=>{const result=await act(()=>post('/imports/sample'));if(result){openBatch(result.id);notify(result.count+' pekerjaan contoh diimpor. Data surat tetap perlu diperiksa.');}};
  const uploadFile=async(file?:File)=>{if(!file)return;setBusy(true);try{const form=new FormData();form.append('file',file);setInspection(await api('/imports/inspect',{method:'POST',body:form}));}catch(e){notify((e as Error).message,true);}finally{setBusy(false);if(fileInput.current)fileInput.current.value='';}};
  async function logout() {
    setLoggingOut(true);
    try {
      await post('/auth/logout');
    } catch(error) {
      setLoggingOut(false);
      notify((error as Error).message,true);
      return;
    }
    window.history.replaceState(null,'',window.location.pathname+window.location.search);
    window.location.reload();
  }
  const selectedWorks=data.records.filter(r=>selected.has(r.id));
  const editingRecord=data.records.find(r=>r.id===editing);
  const sourceFlags=data.records.filter(r=>r.issues.some(i=>['V-05','V-07','V-08'].includes(i.code)));
  const completePDFs=data.metrics?.generatedPDFs??data.jobs.reduce((sum,j)=>sum+j.completed,0);
  const openJob=async(jobId:string)=>{try{setSelectedJob(await api('/jobs/'+jobId));}catch(e){notify((e as Error).message,true);}};
  if(boot)return <div className="boot-screen" role="status"><Brand/><LoaderCircle className="spin" size={24}/><span>Memeriksa sesi…</span></div>;
  if(!user)return <Auth needsSetup={needsSetup} onLogin={u=>{setData(emptyWorkspace);setWorkspaceReady(false);setWorkspaceError('');setNeedsSetup(false);setUser(u);}} notify={notify} toast={toast}/>;
  return <div className="app-shell" ref={keepMobileNavigationAtBottom}>
    <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden onChange={e=>uploadFile(e.target.files?.[0])}/>
    <aside className="sidebar">
      <div className="sidebar-brand"><Brand/></div>
      <div className="workspace-switch">
        <span className="workspace-mark"><Building2 size={18}/></span>
        <div><strong>PLN Distribusi</strong><span>Workspace internal</span></div>
      </div>
      <nav aria-label="Navigasi ruang kerja">
        {NAV.map(({key,label,icon:Icon})=><button key={key} onClick={()=>navigate(key)} className={'nav-item '+(page===key?'active':'')} aria-current={page===key?'page':undefined}><Icon size={19} strokeWidth={1.7}/><span>{label}</span></button>)}
        {hasRole(user,'admin')&&<><div className="nav-separator"/><button className={'nav-item '+(page==='settings'?'active':'')} aria-current={page==='settings'?'page':undefined} onClick={()=>navigate('settings')}><Settings2 size={19} strokeWidth={1.7}/><span>Pengaturan</span></button></>}
      </nav>
      <div className="sidebar-spacer"/>
      <div className="sidebar-user"><div className="avatar">{user.name.split(' ').map(s=>s[0]).slice(0,2).join('').toUpperCase()}</div><div><strong>{user.name}</strong><span>{user.roles.includes('admin')?'Administrator':user.roles.includes('reviewer')?'Pemeriksa':'Operator'}</span></div><button className="icon-button" aria-label="Keluar akun" title="Keluar" disabled={loggingOut} onClick={logout}><LogOut size={16}/></button></div>
    </aside>
    <div className="main-shell">
    <header className="topbar">
      <div className="topbar-brand"><Brand/></div>
      <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13}/><strong>{PAGE_NAMES[page]}</strong></div>
      <div className="topbar-actions">
        <span className="today">{new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta'}).format(new Date())}</span>
        <span className="topbar-divider"/>
        <button className="icon-button" aria-label="Panduan penggunaan" onClick={()=>setHelp(true)}><HelpCircle size={18}/></button>
        <button className="icon-button notification-button" aria-label="Lihat aktivitas" onClick={()=>setActivity(true)}><Bell size={18}/>{running&&<i/>}</button>
        <ProfileDropdown user={user} loggingOut={loggingOut} onLogout={logout}/>
      </div>
    </header>
    <main className={'main-content '+(page==='generate'?'generate-content':'')}>
    {workspaceReady?<Suspense fallback={<WorkspaceLoading/>}>
    {page==='home'&&<>
      <div className="page-title"><div><h1>Ikhtisar</h1><p>Ringkasan impor, pemeriksaan, dan penerbitan berita acara.</p></div></div>
      <section className="hero">
        <div className="hero-copy">
          <h2>Buat berita acara dari Excel</h2>
          <p>Impor pekerjaan untuk menyiapkan BA Pemasukan Tegangan dan BA STOP.</p>
          <div className="hero-actions">
            {hasRole(user,'operator')&&<Button onClick={startNewProcess} disabled={busy}><Plus size={17}/> Buat dokumen</Button>}
            {data.records.length>0?<button className="hero-link" onClick={()=>navigate('generate')}>Lanjutkan pekerjaan <ArrowRight size={14}/></button>:data.sampleAvailable&&hasRole(user,'operator')&&<button className="hero-link" disabled={busy} onClick={importSample}>Coba dengan file contoh <ArrowUpRight size={14}/></button>}
          </div>
        </div>
        <DocumentArt/>
      </section>
      <div className="stats-grid">{[{label:'Pekerjaan terimpor',value:data.records.length,sub:`${data.batches.length} batch data`,icon:FileSpreadsheet,color:'green'},{label:'Catatan pada sumber',value:sourceFlags.length,sub:'Status, volume nol, atau WO berulang',icon:AlertTriangle,color:'amber'},{label:'Pekerjaan disetujui',value:data.records.filter(r=>r.status==='approved').length,sub:'Siap diterbitkan menjadi PDF',icon:ShieldCheck,color:'green'},{label:'PDF dihasilkan',value:completePDFs,sub:'Tersimpan pada riwayat dokumen',icon:FileText,color:'blue'}].map(({label,value,sub,icon:Icon,color})=><div className="stat-card" key={label}><div><span>{label}</span><div className={'stat-icon '+color}><Icon size={18} strokeWidth={1.7}/></div></div><strong>{value.toLocaleString('id-ID')}</strong><small>{sub}</small></div>)}</div>
      <div className="dashboard-grid"><section className="panel recent-panel"><div className="panel-heading"><div><h3>Aktivitas terbaru</h3><p>Data pekerjaan yang terakhir Anda unggah.</p></div><button className="text-button" onClick={()=>navigate('generate')}>Lihat semua <ArrowUpRight size={14}/></button></div>{!data.batches.length?<Empty title="Ruang untuk pekerjaan pertama Anda" description={data.sampleAvailable?"Unggah Excel atau gunakan file contoh untuk mulai menyusun berita acara.":"Unggah Excel untuk mulai menyusun berita acara."} action={data.sampleAvailable&&<button className="text-button" onClick={importSample} disabled={busy||!hasRole(user,'operator')}>Gunakan file contoh <ArrowRight size={14}/></button>}/>:<div className="recent-list">{data.batches.slice(0,4).map(b=><button className="recent-row" key={b.id} onClick={()=>openBatch(b.id)}><div className="excel-icon"><FileSpreadsheet size={21}/></div><div className="recent-description"><strong>{b.name}</strong><span>{data.records.filter(r=>r.batchId===b.id).length} pekerjaan · {b.sheet}</span></div><div className="recent-state"><Badge tone="green">Impor selesai</Badge><time>{timeLabel(b.created)}</time></div><ChevronRight size={16}/></button>)}</div>}</section><section className="panel unit-panel"><div className="panel-heading"><div><h3>Pekerjaan per ULP</h3><p>Sebaran data yang telah diimpor.</p></div><Building2 size={18}/></div><div className="unit-bars">{data.profiles.map(p=>{const count=data.records.filter(r=>r.raw.ulp===p.ulp).length,max=Math.max(1,...data.profiles.map(p=>data.records.filter(r=>r.raw.ulp===p.ulp).length));return <div className="unit-bar" key={p.id}><div><span>{p.ulp.toLowerCase().replace(/\b\w/g,s=>s.toUpperCase())}</span><strong>{count}</strong></div><div className="bar-track"><span style={{width:`${count/max*100}%`}}/></div></div>;})}</div><footer>{data.records.length} pekerjaan di {new Set(data.records.map(r=>r.raw.ulp)).size} unit layanan</footer></section></div>
      <div className="bottom-note"><ShieldCheck size={15}/><span>Data sumber tetap tersimpan. Setiap perubahan dan persetujuan dapat ditelusuri.</span><span className="version-label">ARUS WORKSPACE · V1.0</span></div>
    </>}
    {(workflowVisited||page==='generate')&&<div hidden={page!=='generate'}><DocumentWorkflow key={workflowVersion} visiblePage={page==='generate'} newProcess={startNewProcess} data={data} user={user} mode={mode} setMode={setMode} batch={batch} setBatch={setBatch} selected={selected} setSelected={setSelected} upload={()=>fileInput.current?.click()} sample={importSample} busy={busy} edit={(id,tab)=>{setEditingTab(tab??'surat');setEditing(id);}} bulk={()=>setBulk(true)} number={()=>setNumberPlan(true)} remove={setDeleteTarget} setup={target=>{setMasterTarget(target);navigate('masters');}} history={()=>navigate('history')} refresh={refresh} notify={notify}/></div>}
    {page==='masters'&&<Masters data={data} user={user} refresh={refresh} notify={notify} target={masterTarget} onBack={masterTarget?()=>{setMasterTarget(null);navigate('generate');}:undefined}/>}
    {page==='settings'&&<Settings data={data} user={user} refresh={refresh} notify={notify}/>}
    {page==='history'&&<ProcessHistory data={data} refresh={refresh} notify={notify} newProcess={startNewProcess} openJob={openJob} onDeleted={historyDeleted}/>}
    </Suspense>:workspaceError?<div className="callout warning" role="alert"><AlertTriangle size={19}/><div><strong>Data ruang kerja belum dapat dimuat</strong><p>{workspaceError}</p><Button variant="secondary" onClick={()=>void refresh().catch(()=>{})}><RefreshCw size={14}/> Coba lagi</Button></div></div>:<WorkspaceLoading/>}
    </main><footer className="workspace-footer"><span>arus. <span>Ruang kerja dokumen yang lebih teratur.</span></span><span><span className="status-dot"/> Workspace tersimpan secara lokal</span></footer></div>
    <nav className="bottom-navigation" aria-label="Navigasi utama">
      {MOBILE_NAV.map(({key,label,icon:Icon})=><button key={key} type="button" onClick={()=>navigate(key)} aria-current={page===key?'page':undefined}><span className="bottom-navigation-icon"><Icon size={21} aria-hidden="true"/></span><span>{label}</span></button>)}
      <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-current={page==='masters'||page==='settings'?'true':undefined} onClick={()=>setMoreOpen(true)}><span className="bottom-navigation-icon"><MoreHorizontal size={21} aria-hidden="true"/></span><span>Lainnya</span></button>
    </nav>
    {moreOpen&&<Modal title="Lainnya" className="navigation-sheet" onClose={()=>setMoreOpen(false)}>
      <nav aria-label="Halaman lainnya" className="more-navigation">
        <button type="button" aria-current={page==='masters'?'page':undefined} onClick={()=>navigate('masters')}><Layers size={21} aria-hidden="true"/> Template &amp; master <ChevronRight size={17} aria-hidden="true"/></button>
        {hasRole(user,'admin')&&<button type="button" aria-current={page==='settings'?'page':undefined} onClick={()=>navigate('settings')}><Settings2 size={21} aria-hidden="true"/> Pengaturan <ChevronRight size={17} aria-hidden="true"/></button>}
      </nav>
    </Modal>}
    {toast&&<div className={'toast '+(toast.error?'toast-error':'')} role="status">{toast.error?<AlertTriangle size={19}/>:<Check size={19}/>}<span>{toast.text}</span><button className="icon-button" aria-label="Tutup notifikasi" onClick={()=>setToast(null)}><X size={16}/></button></div>}
    {busy&&<div className="busy-indicator" role="status"><LoaderCircle size={16} className="spin"/> Memproses…</div>}
    {editingRecord&&<RecordEditor initialTab={editingTab} record={editingRecord} matches={data.records.filter(w=>w.raw.wo===editingRecord.raw.wo)} batches={data.batches} user={user} mode={mode} onClose={()=>setEditing(null)} onRefresh={refresh} notify={notify}/>}
    {inspection&&<ImportDialog inspection={inspection} onClose={()=>setInspection(null)} onImport={async(body:any)=>{const result=await act(()=>post('/imports',body),'Data pekerjaan berhasil diimpor.');if(result){openBatch(result.id);setInspection(null);}}} busy={busy}/>}
    {bulk&&<SharedDataDialog records={selectedWorks} mode={mode} onClose={()=>setBulk(false)} onSaved={refresh} notify={notify}/>}
    {selectedJob&&<Modal title={`Proses #${selectedJob.id.slice(0,8)}`} description={`${timeLabel(selectedJob.created)} · ${selectedJob.completed}/${selectedJob.total} PDF`} wide onClose={()=>setSelectedJob(null)} footer={<><StatusBadge status={selectedJob.status}/><div className="button-group">{selectedJob.canRetry&&hasRole(user,'reviewer')&&<Button variant="secondary" onClick={async()=>{const result=await act(()=>post(`/jobs/${selectedJob.id}/retry`),'Proses gagal diulang dengan nomor yang sama.');if(result)setSelectedJob(null);}}><RefreshCw size={14}/> Ulangi yang gagal</Button>}{selectedJob.items.some((item:any)=>item.status==='succeeded')&&!['running','queued'].includes(selectedJob.status)&&<ZipDownload key={selectedJob.id} jobId={selectedJob.id} label={selectedJob.status==='succeeded'?'Unduh ZIP lengkap':'Unduh hasil berhasil'}/>}</div></>}><div className="job-items">{selectedJob.items.map((item:any)=>{const w=item.snapshot.work;return <article key={w.id}><div><strong>{w.raw.wo} · {w.raw.customer}</strong><small>{w.sourceSheet} · baris {w.sourceRow}</small></div><Badge tone={item.status==='succeeded'?'green':item.status==='failed'?'red':'neutral'}>{item.status==='succeeded'?'Lengkap':item.status==='failed'?'Gagal':'Menunggu'}</Badge>{item.error&&<p className="error-text">{item.error}</p>}<div className="artifact-links">{selectedJob.artifacts.filter((a:any)=>a.record_id===w.id).map((a:any)=><a key={a.id} href={`/api/files/${a.id}`}>{a.format==='xlsx'?<FileSpreadsheet size={13}/>:<FileText size={13}/>} {a.format==='xlsx'?'Unduh Excel':a.kind==='pt'?'PDF Pemasukan Tegangan':'PDF BA STOP'} <Download size={12}/></a>)}</div></article>;})}</div></Modal>}
    {deleteTarget&&<DeleteImportDialog target={deleteTarget} onClose={()=>setDeleteTarget(null)} notify={notify} onDeleted={async result=>{const removed=new Set(result.deletedIds);setSelected(old=>new Set([...old].filter(id=>!removed.has(id))));setEditing(old=>old&&removed.has(old)?null:old);if(deleteTarget.type==='all')startNewProcess();else if(result.deletedBatchIds.includes(batch))setBatch('');setDeleteTarget(null);setData(old=>({...old,records:old.records.filter(r=>!removed.has(r.id)),batches:old.batches.filter(b=>!result.deletedBatchIds.includes(b.id))}));try{await refresh();}catch(e){notify((e as Error).message,true);}}}/>}
    {numberPlan&&<NumberPlan works={selectedWorks} mode={mode} onClose={()=>setNumberPlan(false)} onSaved={refresh} notify={notify}/>}
    {help&&<Modal title="Alur kerja yang terjaga" description="Dari file Excel hingga surat siap ditandatangani." onClose={()=>setHelp(false)}><div className="guide-steps">{[['01','Unggah data pekerjaan','Pilih XLS/XLSX, periksa sheet serta pemetaan kolom. Header dan total tidak ikut menjadi pekerjaan.'],['02','Lengkapi & verifikasi','Isi data surat dan rincian aktiva. Periksa status khusus, WO berulang, dan volume nol.'],['03','Periksa kedua surat','Lihat PDF draf, ajukan, lalu minta Pemeriksa menyetujui isinya. Perubahan data membatalkan persetujuan.'],['04','Terbitkan & unduh','Terbitkan pekerjaan yang sudah disetujui. Unduh PDF dan formulir Excel dari Riwayat, atau ambil semuanya dalam satu ZIP.']].map(([n,t,p])=><div key={n}><span>{n}</span><div><h3>{t}</h3><p>{p}</p></div></div>)}</div><div className="callout"><ShieldCheck size={18}/><p>Admin menyiapkan profil ULP dan mengesahkan kedua template melalui Template & Master sebelum penerbitan final.</p></div></Modal>}
    {activity&&<Modal title="Aktivitas workspace" description="Ringkasan proses dan unggahan terbaru." onClose={()=>setActivity(false)}>{!data.jobs.length&&!data.batches.length?<Empty title="Belum ada aktivitas" description="Unggahan dan proses penerbitan Anda akan muncul di sini."/>:<div className="activity-list">{data.jobs.slice(0,5).map(j=><button key={j.id} onClick={()=>{setActivity(false);navigate('history');openJob(j.id);}}><FileText size={20}/><div><strong>Penerbitan {j.items.length} pekerjaan</strong><small>{timeLabel(j.created)}</small></div><StatusBadge status={j.status}/></button>)}{data.batches.slice(0,5).map(b=><button key={b.id} onClick={()=>{openBatch(b.id);setActivity(false);}}><FileSpreadsheet size={20}/><div><strong>{b.name}</strong><small>{timeLabel(b.created)}</small></div><Badge tone="green">Diimpor</Badge></button>)}</div>}</Modal>}
  </div>;
}
function ProfileDropdown({user,loggingOut,onLogout}:{user:User;loggingOut:boolean;onLogout:()=>void}) {
  const [open,setOpen]=useState(false);
  const wrapper=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const initial=user.name.slice(0,1).toUpperCase();

  useEffect(()=>{
    if(!open)return;
    const dismissOutside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!wrapper.current?.contains(event.target))setOpen(false);
    };
    document.addEventListener('pointerdown',dismissOutside);
    return()=>document.removeEventListener('pointerdown',dismissOutside);
  },[open]);

  return <div className="profile-control" ref={wrapper}
    onBlur={event=>{
      if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))setOpen(false);
    }}
    onKeyDown={event=>{
      if(!open||event.key!=='Escape')return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }}>
    <button type="button" className="avatar profile-button" ref={trigger} aria-label="Profil akun" title="Profil akun" aria-expanded={open} aria-controls="account-profile" onClick={()=>setOpen(value=>!value)}>{initial}</button>
    <div className="profile-dropdown" id="account-profile" role="group" aria-label="Profil akun" hidden={!open}>
      <div className="account-card profile-card">
        <div className="avatar" aria-hidden="true">{initial}</div>
        <div><strong>{user.name}</strong><p>{user.email}</p></div>
      </div>
      <div className="role-list">{user.roles.map(role=><Badge key={role} tone="green">{ROLE_NAMES[role]}</Badge>)}</div>
      <Button type="button" onClick={onLogout} loading={loggingOut}><LogOut size={16} aria-hidden="true"/> Keluar akun</Button>
    </div>
  </div>;
}
function WorkspaceLoading(){
  return <div className="panel delete-loading" role="status"><LoaderCircle className="spin" size={19}/> Memuat data ruang kerja…</div>;
}
function Auth({needsSetup,onLogin,notify,toast}:{needsSetup:boolean;onLogin:(u:User)=>void;notify:(m:string,e?:boolean)=>void;toast:{text:string;error:boolean}|null}) {
  const [name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false);
  const [passwordVisible,setPasswordVisible]=useState(false);
  const passwordActionLabel=passwordVisible?'Sembunyikan kata sandi':'Tampilkan kata sandi';
  const PasswordIcon=passwordVisible?EyeOff:Eye;
  const passwordAction=<button type="button" className="password-toggle" aria-label={passwordActionLabel} title={passwordActionLabel} onClick={()=>setPasswordVisible(visible=>!visible)}><PasswordIcon size={18} aria-hidden="true"/></button>;
  return <div className="auth-layout"><section className="auth-story"><Brand inverse/><div><span className="hero-kicker">RUANG KERJA DOKUMEN PLN</span><h1>Alirkan data.<br/>Selesaikan<br/><em>lebih banyak.</em></h1><p>Dari spreadsheet menjadi berita acara.<br/>Satu alur yang rapi, dari awal sampai akhir.</p><DocumentArt/></div><footer><ShieldCheck size={16}/> Dirancang untuk data yang terverifikasi.</footer></section><section className="auth-form-side"><div className="auth-mobile-brand"><Brand/></div><form className="auth-form" onSubmit={async e=>{e.preventDefault();setPasswordVisible(false);setBusy(true);try{const result=await post(needsSetup?'/auth/setup':'/auth/login',{name,email,password});onLogin(result.user);}catch(error){notify((error as Error).message,true);}finally{setBusy(false);}}}><Badge tone="green">{needsSetup?'Workspace baru':'Selamat datang kembali'}</Badge><h2>{needsSetup?'Siapkan ruang kerja Anda.':'Lanjutkan pekerjaan Anda.'}</h2><p>{needsSetup?'Buat akun administrator pertama untuk mengatur data, template, dan akses tim.':'Masuk untuk mengelola pekerjaan dan menerbitkan berita acara.'}</p>{needsSetup&&<Field label="Nama lengkap"><input autoComplete="name" required value={name} onChange={e=>setName(e.target.value)} placeholder="Nama Anda" minLength={2}/></Field>}<Field label="Email"><input type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@perusahaan.co.id"/></Field><Field label="Kata sandi" className="auth-password" controlAction={passwordAction} hint={needsSetup?'Minimal 10 karakter. Gunakan kata sandi yang kuat.':undefined}><input required type={passwordVisible?'text':'password'} spellCheck={false} autoCapitalize="none" autoComplete={needsSetup?'new-password':'current-password'} minLength={needsSetup?10:undefined} value={password} onChange={e=>setPassword(e.target.value)} placeholder={needsSetup?'Buat kata sandi':'Masukkan kata sandi'}/></Field><Button loading={busy} type="submit" className="auth-submit">{needsSetup?'Buat workspace':'Masuk workspace'} <ArrowRight size={17}/></Button><div className="auth-local-note"><ShieldCheck size={15}/><span>Data disimpan pada workspace internal Anda.</span></div></form><footer>arus. <span>Dokumen lebih teratur, pekerjaan lebih ringan.</span></footer></section>{toast&&<div className={'toast '+(toast.error?'toast-error':'')} role="status"><AlertTriangle size={18}/>{toast.text}</div>}</div>;
}
