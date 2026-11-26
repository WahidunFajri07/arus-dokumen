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
export function Modal({title,description,children,onClose,wide=false,footer}:{title:string;description?:string;children:ReactNode;onClose:()=>void;wide?:boolean;footer?:ReactNode}) {
  const ref=useRef<HTMLDivElement>(null),closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=> {
    const prior=document.activeElement as HTMLElement;const old=document.body.style.overflow;document.body.style.overflow='hidden';
    ref.current?.querySelector<HTMLElement>('[data-autofocus], input, button, select')?.focus();
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')closeRef.current();if(e.key==='Tab'){const items=[...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')].filter(el=>el.offsetParent!==null);const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
    document.addEventListener('keydown',onKey);return()=>{document.body.style.overflow=old;document.removeEventListener('keydown',onKey);prior?.focus();};
  },[]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className={'modal '+(wide?'modal-wide':'')} ref={ref} role="dialog" aria-modal="true" aria-labelledby="dialog-title"><header className="modal-header"><div><h2 id="dialog-title">{title}</h2>{description&&<p>{description}</p>}</div><button className="icon-button" aria-label="Tutup dialog" onClick={onClose}><X size={20}/></button></header><div className="modal-body">{children}</div>{footer&&<footer className="modal-footer">{footer}</footer>}</div></div>;
}
export function Empty({title,description,action}:{title:string;description:string;action?:ReactNode}) {return <div className="empty"><div className="empty-icon"><FileText size={27} strokeWidth={1.4}/></div><h3>{title}</h3><p>{description}</p>{action}</div>;}
export function DocumentArt() {return <div className="document-art" aria-hidden="true"><span className="orbit orbit-one"/><span className="orbit orbit-two"/><div className="floating-tag"><Check size={13}/> Data terverifikasi</div><div className="mini-sheet back-sheet"><div className="mini-logo"/><div className="mini-line long"/><div className="mini-line"/></div><div className="mini-sheet front-sheet"><div className="mini-letterhead"><div className="mini-logo"/><span>PT. PLN (PERSERO)<br/>DISTRIBUSI JAWA BARAT</span></div><div className="mini-title">BERITA ACARA<br/>SERAH TERIMA OPERASI</div><div className="mini-line long"/><div className="mini-line long"/><div className="mini-line"/><div className="mini-table">{Array.from({length:4},(_,i)=><i key={i}/>)}</div><div className="mini-signatures"><span/><span/></div></div><span className="art-badge"><ArrowUpRight size={22}/></span></div>;}
export function PDFPreview({recordId,revision,kind:chosenKind,mode,onKindChange}:{recordId?:string;revision?:number;kind:Kind;mode:Mode;onKindChange:(kind:Kind)=>void}) {
  const kind=mode==='paket'?chosenKind:mode;
  const canvas=useRef<HTMLCanvasElement>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pages,setPages]=useState(1),[page,setPage]=useState(1),[scale,setScale]=useState(1);
  useEffect(()=>setPage(1),[recordId,kind]);
  useEffect(()=> {
    if(!recordId)return;
    let gone=false,task:any;
    setBusy(true);setError('');
    (async()=> {
      const pdfjs=await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc='/pdf.worker.min.mjs';
      task=pdfjs.getDocument({url:`/api/records/${recordId}/preview?kind=${kind}&revision=${revision}`,withCredentials:true});
      const pdf=await task.promise;
      if(gone)return;
      setPages(pdf.numPages);
      const p=await pdf.getPage(Math.min(page,pdf.numPages)),viewport=p.getViewport({scale:1.5});
      if(gone||!canvas.current)return;
      canvas.current.width=viewport.width;canvas.current.height=viewport.height;
      await p.render({canvas:canvas.current,canvasContext:canvas.current.getContext('2d')!,viewport}).promise;
    })().catch(e=>{if(!gone)setError('Pratinjau belum dapat dimuat. Buka PDF untuk melihat dokumen.');}).finally(()=>{if(!gone)setBusy(false);});
    return()=>{gone=true;task?.destroy();};
  },[recordId,revision,kind,page]);
  return <section className="preview-panel"><header className="preview-header"><div className="eyebrow">PRATINJAU DOKUMEN</div><Badge tone="amber">Draf</Badge></header>{mode==='paket'&&<div className="segmented" role="group" aria-label="Jenis surat untuk pratinjau"><button className={kind==='pt'?'active':''} aria-pressed={kind==='pt'} onClick={()=>onKindChange('pt')}>Pemasukan Tegangan</button><button className={kind==='stop'?'active':''} aria-pressed={kind==='stop'} onClick={()=>onKindChange('stop')}>BA STOP</button></div>}<div className="preview-toolbar"><span>{recordId?`Halaman ${page} dari ${pages}`:'Belum ada dokumen'}</span><div><button className="icon-button" aria-label="Perkecil pratinjau" onClick={()=>setScale(s=>Math.max(.65,s-.1))} disabled={!recordId||scale<=.65}>−</button><span>{Math.round(scale*100)}%</span><button className="icon-button" aria-label="Perbesar pratinjau" onClick={()=>setScale(s=>Math.min(1.5,s+.1))} disabled={!recordId||scale>=1.5}>+</button>{recordId&&<a className="icon-button" title="Buka PDF" aria-label="Buka PDF di tab baru" href={`/api/records/${recordId}/preview?kind=${kind}`} target="_blank" rel="noreferrer"><ExternalLink size={14}/></a>}</div></div><div className="pdf-stage">{recordId?<><canvas ref={canvas} style={{width:`${scale*100}%`}} aria-label="Pratinjau PDF berita acara"/>{busy&&<div className="preview-loading"><LoaderCircle size={20} className="spin"/> Memuat PDF…</div>}{error&&<p className="preview-error">{error}</p>}</>:<div className="preview-empty"><FileText size={38} strokeWidth={1}/><p>Pilih pekerjaan untuk melihat<br/>pratinjau suratnya.</p></div>}</div><footer className="preview-footer"><span><span className="status-dot"/> Isi mengikuti data pekerjaan</span>{pages>1&&<div><button className="icon-button" aria-label="Halaman sebelumnya" disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={15}/></button><button className="icon-button" aria-label="Halaman berikutnya" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}><ChevronRight size={15}/></button></div>}</footer></section>;
}
