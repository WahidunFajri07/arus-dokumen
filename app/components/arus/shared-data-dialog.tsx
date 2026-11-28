'use client';
import {useEffect,useState} from 'react';
import {Button,Field,Modal} from './ui';
import {post} from '../../shared/client';
import type {Mode,Supplement,WorkView} from '../../shared/domain';
import {SUPPLEMENT_FIELDS} from '../../shared/import-mapping';
import {DOCUMENT_FIELDS,signerFields} from '../../shared/document-fields';
import {kinds} from '../../shared/domain';
import {isLetterDate,isSignerName} from '../../shared/letter-data';
type Plan={count:number;fieldCount:number;planHash:string;changes:{id:string;wo:string;ulp:string;fields:{field:keyof Supplement;before:string;after:string}[]}[]};
export function SharedDataDialog({records,mode,onClose,onSaved,notify}:{records:WorkView[];mode:Mode;onClose:()=>void;onSaved:()=>Promise<void>;notify:(message:string,error?:boolean)=>void}) {
  const [values,setValues]=useState<Partial<Supplement>>({}),[fillEmptyOnly,setFillEmptyOnly]=useState(true),[plan,setPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
  useEffect(()=>{setPlan(null);setConfirm(false);},[values,fillEmptyOnly,mode,records.map(w=>w.id+':'+w.revision).join('|')]);
  const allowed=new Set([...signerFields(mode),...records.flatMap(w=>w.requiredSupplementFields??kinds(mode).flatMap(k=>DOCUMENT_FIELDS[k].map(([f])=>f)))]);
  const fields=SUPPLEMENT_FIELDS.filter(([field])=>allowed.has(field)&&!isLetterDate(field)&&field!=='numberPT'&&field!=='numberSTOP');
  const body={ids:records.map(w=>w.id),revisions:Object.fromEntries(records.map(w=>[w.id,w.revision])),mode,supplement:Object.fromEntries(fields.filter(([field])=>values[field]?.trim()).map(([field])=>[field,values[field]])),fillEmptyOnly};
  const preview=async()=>{setBusy(true);setError('');try{setPlan(await post<Plan>('/records/shared-data',{...body,apply:false}));setConfirm(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  const save=async()=>{if(!plan)return;setBusy(true);setError('');try{const result=await post<Plan>('/records/shared-data',{...body,apply:true,planHash:plan.planHash});notify(`Isian ${result.count} pekerjaan disimpan.`);await onSaved();onClose();}catch(e){setPlan(null);setError((e as Error).message);}finally{setBusy(false);}};
  return <Modal title={`Lengkapi ${records.length} pekerjaan bersama`} description="Isi nama petugas dan data surat yang sama untuk pekerjaan terpilih. Tanggal BA mengikuti Excel tiap pekerjaan." wide onClose={onClose} footer={<><span className="muted">Nomor BA diatur melalui penomoran surat</span>{plan?<Button loading={busy} disabled={!confirm||!plan.count} onClick={save}>Terapkan ke {plan.count} pekerjaan</Button>:<Button loading={busy} disabled={!records.length} onClick={preview}>Periksa perubahan</Button>}</>}>
    <label className="checkbox-label"><input disabled={busy} type="checkbox" checked={fillEmptyOnly} onChange={e=>setFillEmptyOnly(e.target.checked)}/><span>Hanya lengkapi isian kosong atau nilai awal</span></label>
    {!fillEmptyOnly&&<div className="callout warning"><p>Field yang Anda isi akan mengganti nilai pada pekerjaan terpilih. Periksa nilai sebelum dan sesudah pada pratinjau.</p></div>}
    <div className="form-grid">{fields.map(([key,label])=><Field label={label} hint={isSignerName(key)?'Opsional':undefined} key={key}><input disabled={busy} value={values[key]??''} onChange={e=>setValues(s=>({...s,[key]:e.target.value}))} placeholder="Biarkan kosong untuk mempertahankan nilai"/></Field>)}</div>
    {error&&<div className="callout warning" role="alert">{error}</div>}
    {plan&&<section aria-label="Pratinjau isian bersama"><h3>{plan.count} pekerjaan · {plan.fieldCount} perubahan isian</h3>{!plan.count&&<p>Belum ada perubahan. Isi nilai yang ingin diterapkan pada pekerjaan terpilih.</p>}<div className="table-scroll shared-data-preview"><table><thead><tr><th>WO / ULP</th><th>Field</th><th>Sebelum</th><th>Sesudah</th></tr></thead><tbody>{plan.changes.slice(0,30).flatMap(c=>c.fields.map(f=><tr key={c.id+f.field}><td>{c.wo}<small className="block muted">{c.ulp}</small></td><td>{SUPPLEMENT_FIELDS.find(([key])=>key===f.field)?.[1]??f.field}</td><td>{f.before||'Kosong'}</td><td>{f.after}</td></tr>))}</tbody></table></div>{plan.changes.length>30&&<p className="small muted">Menampilkan 30 pekerjaan pertama dari {plan.count} pekerjaan yang berubah.</p>}<label className="checkbox-label"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/><span>Saya telah memeriksa perubahan. Persetujuan dan keputusan pemeriksaan pada {plan.count} pekerjaan yang berubah akan dibatalkan.</span></label></section>}
  </Modal>;
}
