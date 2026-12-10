'use client';
import { useEffect,useRef,useState,useId,cloneElement,isValidElement } from 'react';
import type { ReactNode, ButtonHTMLAttributes } from 'react';
import type {Kind,Mode} from '../../shared/domain';
import { ArrowUpRight, Check, X, LoaderCircle, FileText, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';

export function Brand({inverse=false}:{inverse?:boolean}) {return <div className={'brand '+(inverse?'brand-inverse':'')}><svg width="33" height="33" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="12" fill="currentColor"/><path d="m11 26 9-15 9 15M15 21h13" fill="none" stroke="#e0efb9" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/></svg><span>arus<span className="brand-dot">.</span></span></div>;}
export function Button({children,variant='primary',loading=false,className='',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'secondary'|'ghost'|'danger';loading?:boolean}) {return <button {...props} disabled={props.disabled||loading} className={`button button-${variant} ${className}`}>{loading?<LoaderCircle size={16} className="spin"/>:null}{children}</button>;}
export function Badge({children,tone='neutral'}:{children:ReactNode;tone?:'neutral'|'green'|'amber'|'red'|'blue'}){return <span className={'badge badge-'+tone}><span className="status-dot"/>{children}</span>;}
export function StatusBadge({status}:{status:string}) {const map:Record<string,[string,'neutral'|'green'|'amber'|'red'|'blue']>={error:['Perlu dilengkapi','red'],review:['Perlu diperiksa','amber'],ready:['Siap diajukan','blue'],submitted:['Menunggu persetujuan','blue'],approved:['Disetujui','green'],succeeded:['Selesai','green'],queued:['Dalam antrean','neutral'],running:['Diproses','blue'],failed:['Gagal','red'],partial_failed:['Sebagian gagal','amber']};const s=map[status]||[status,'neutral'];return <Badge tone={s[1]}>{s[0]}</Badge>;}
export function Field({label,hint,children,className='',controlAction}:{label:string;hint?:string;children:ReactNode;className?:string;controlAction?:ReactNode}) {
  const fieldId=useId();
  const control=isValidElement(children)?cloneElement(children as React.ReactElement<Record<string,unknown>>,{id:fieldId,'aria-describedby':hint?fieldId+'-hint':undefined}):children;
  return <div className={'field '+className}>
    <label htmlFor={fieldId}>{label}</label>
    {controlAction?<div className="field-control">{control}{controlAction}</div>:control}
    {hint&&<small id={fieldId+'-hint'}>{hint}</small>}
  </div>;
}
export function Modal({title,description,children,onClose,wide=false,footer,className=''}:{title:string;description?:string;children:ReactNode;onClose:()=>void;wide?:boolean;footer?:ReactNode;className?:string}) {
  const ref=useRef<HTMLDivElement>(null),closeRef=useRef(onClose),titleId=useId();
  closeRef.current=onClose;
  useEffect(()=>{
    const dialog=ref.current!;
    const tabbable=()=>Array.from(dialog.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, a[href], summary, [tabindex]',
    )).filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length>0);
    const prior=document.activeElement as HTMLElement|null;
    const initial=dialog.querySelector<HTMLElement>('[data-autofocus]')??tabbable()[0]??dialog;
    initial.focus({preventScroll:true});

    const onKey=(event:KeyboardEvent)=>{
      const dialogs=Array.from(document.querySelectorAll<HTMLElement>('.modal')).filter(el=>el.getClientRects().length>0);
      if(dialogs.at(-1)!==dialog||event.defaultPrevented)return;
      if(event.key==='Escape'){
        event.preventDefault();
        closeRef.current();
      }
      if(event.key!=='Tab')return;
      const items=tabbable(),first=items[0],last=items.at(-1);
      const focused=document.activeElement;
      if(!items.length||focused===dialog||!dialog.contains(focused)||(event.shiftKey?focused===first:focused===last)){
        event.preventDefault();
        ((event.shiftKey?last:first)??dialog).focus();
      }
    };
    document.addEventListener('keydown',onKey);
    return()=>{
      document.removeEventListener('keydown',onKey);
      if(prior?.isConnected)prior.focus({preventScroll:true});
    };
  },[]);
  return <div className={`modal-backdrop ${className}`} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className={'modal '+(wide?'modal-wide':'')} ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}><header className="modal-header"><div><h2 id={titleId}>{title}</h2>{description&&<p>{description}</p>}</div><button className="icon-button" aria-label="Tutup dialog" onClick={onClose}><X size={20}/></button></header><div className="modal-body">{children}</div>{footer&&<footer className="modal-footer">{footer}</footer>}</div></div>;
}
export function Empty({title,description,action}:{title:string;description:string;action?:ReactNode}) {return <div className="empty"><div className="empty-icon"><FileText size={27} strokeWidth={1.4}/></div><h3>{title}</h3><p>{description}</p>{action}</div>;}
export function DocumentArt() {return <div className="document-art" aria-hidden="true"><span className="orbit orbit-one"/><span className="orbit orbit-two"/><div className="floating-tag"><Check size={13}/> Data terverifikasi</div><div className="mini-sheet back-sheet"><div className="mini-logo"/><div className="mini-line long"/><div className="mini-line"/></div><div className="mini-sheet front-sheet"><div className="mini-letterhead"><div className="mini-logo"/><span>PT. PLN (PERSERO)<br/>DISTRIBUSI JAWA BARAT</span></div><div className="mini-title">BERITA ACARA<br/>SERAH TERIMA OPERASI</div><div className="mini-line long"/><div className="mini-line long"/><div className="mini-line"/><div className="mini-table">{Array.from({length:4},(_,i)=><i key={i}/>)}</div><div className="mini-signatures"><span/><span/></div></div><span className="art-badge"><ArrowUpRight size={22}/></span></div>;}
export function previewUrl(recordId:string,revision:number,mode:Mode,kind:Kind) {
  return `/api/records/${recordId}/preview?revision=${revision}&mode=${mode}&kind=${kind}`;
}
type PreviewStatus='ready'|'error';

export function PDFPreview({url,kind,mode,onKindChange,onResult,onRefresh}:{url:string;kind:Kind;mode:Mode;onKindChange:(kind:Kind)=>void;onResult:(url:string,status:PreviewStatus)=>void;onRefresh:()=>Promise<void>}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [position,setPosition]=useState({url,page:1}),[scale,setScale]=useState(1),[attempt,setAttempt]=useState(0);
  const page=position.url===url?position.page:1;
  const setPage=(page:number)=>setPosition({url,page});
  const [result,setResult]=useState<{key:string;pages:number;error?:'stale'|'unavailable'}>();
  const key=`${url}:${page}:${attempt}`;
  const current=result?.key===key?result:undefined;

  useEffect(()=>{
    let gone=false;
    let task:ReturnType<typeof import('pdfjs-dist')['getDocument']>|undefined;
    (async()=>{
      const pdfjs=await import('pdfjs-dist');
      if(gone)return;
      pdfjs.GlobalWorkerOptions.workerSrc=`/pdf.worker.min.mjs?v=${pdfjs.version}`;
      task=pdfjs.getDocument({url,withCredentials:true});
      const pdf=await task.promise;
      const sheet=await pdf.getPage(Math.min(page,pdf.numPages));
      if(gone||!canvas.current)return;
      const viewport=sheet.getViewport({scale:1.5});
      canvas.current.width=viewport.width;
      canvas.current.height=viewport.height;
      await sheet.render({canvas:canvas.current,canvasContext:canvas.current.getContext('2d')!,viewport}).promise;
      if(!gone){setResult({key,pages:pdf.numPages});onResult(url,'ready');}
    })().catch(error=>{
      if(!gone){
        setResult({key,pages:0,error:error?.status===409?'stale':'unavailable'});
        onResult(url,'error');
      }
    });
    return()=>{gone=true;void task?.destroy().catch(()=>{});};
  },[url,page,key,onResult]);

  const ready=!!current&&!current.error;
  return <section className="preview-panel">
    <header className="preview-header"><div className="eyebrow">PRATINJAU DOKUMEN</div><Badge tone="amber">Draf</Badge></header>
    {mode==='paket'&&<div className="segmented" role="group" aria-label="Jenis surat untuk pratinjau"><button className={kind==='pt'?'active':''} aria-pressed={kind==='pt'} onClick={()=>onKindChange('pt')}>Pemasukan Tegangan</button><button className={kind==='stop'?'active':''} aria-pressed={kind==='stop'} onClick={()=>onKindChange('stop')}>BA STOP</button></div>}
    <div className="preview-toolbar">
      <span>{ready?`Halaman ${page} dari ${current.pages}`:'Pratinjau PDF'}</span>
      <div><button className="icon-button" aria-label="Perkecil pratinjau" onClick={()=>setScale(s=>Math.max(.65,s-.1))} disabled={!ready||scale<=.65}>−</button><span>{Math.round(scale*100)}%</span><button className="icon-button" aria-label="Perbesar pratinjau" onClick={()=>setScale(s=>Math.min(1.5,s+.1))} disabled={!ready||scale>=1.5}>+</button><a className="icon-button" title="Buka PDF" aria-label="Buka PDF di tab baru" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14}/></a></div>
    </div>
    <div className="pdf-stage" aria-busy={!current}>
      <canvas ref={canvas} style={{width:`${scale*100}%`}} hidden={!ready} aria-label="Pratinjau PDF berita acara"/>
      {!current&&<div className="preview-loading" role="status"><LoaderCircle size={20} className="spin"/> Memuat PDF…</div>}
      {current?.error&&<div className="preview-error">
        <p role="alert">{current.error==='stale'?'Data pekerjaan telah berubah. Muat ulang sebelum memeriksa surat.':'Pratinjau PDF gagal dimuat. Coba lagi atau buka PDF di tab baru.'}</p>
        <Button variant="secondary" onClick={async()=>{if(current.error==='stale')await onRefresh().catch(()=>{});setAttempt(a=>a+1);}}>{current.error==='stale'?'Muat ulang data':'Coba lagi'}</Button>
      </div>}
    </div>
    <footer className="preview-footer"><span><span className="status-dot"/> Isi mengikuti data pekerjaan</span>{ready&&current.pages>1&&<div><button className="icon-button" aria-label="Halaman sebelumnya" disabled={page<=1} onClick={()=>setPage(page-1)}><ChevronLeft size={15}/></button><button className="icon-button" aria-label="Halaman berikutnya" disabled={page>=current.pages} onClick={()=>setPage(page+1)}><ChevronRight size={15}/></button></div>}</footer>
  </section>;
}
