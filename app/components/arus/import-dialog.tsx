'use client';
import {useEffect,useState} from 'react';
import {Check} from 'lucide-react';
import {Button,Field,Modal} from './ui';
import {post} from '../../shared/client';
import {LETTER_IMPORT_FIELDS,REQUIRED_IMPORT_FIELDS,mappingProblems} from '../../shared/import-mapping';
import type {ImportHeader,ImportMapping,ImportField} from '../../shared/import-mapping';
import {CIRI_FIX,CIRI_UNUSED_IMPORT_FIELDS,ciriImportMapping} from '../../shared/ciri-fix';

type Sheet={name:string;hidden:boolean;headerRow:number;headers:ImportHeader[];mapping:ImportMapping;ambiguous?:Partial<Record<ImportField,string[]>>;preview:{row:number;values:(string|number|null)[]}[];maxRow:number;sourceFormat?:typeof CIRI_FIX;savedProfile?:{name:string;mapping:ImportMapping}};
type Inspection={id:string;name:string;sheets:Sheet[];suggestedSheet:string;repeated:boolean;companions?:{name:string}[]};
const initialMapping=(sheet:Sheet)=>{
  const saved=sheet.savedProfile?.mapping;
  const mapping={...sheet.mapping,...saved};
  if(saved&&!saved.startDate){
    const legacyDates=[...new Set([saved.datePT,saved.dateSTOP].filter(Boolean))];
    if(legacyDates.length===1)mapping.startDate=legacyDates[0];
  }
  for(const field of ['datePT','dateSTOP','endDate'] as const)delete mapping[field];
  return sheet.sourceFormat===CIRI_FIX?ciriImportMapping(mapping):mapping;
};
export function ImportDialog({inspection,onClose,onImport,busy}:{inspection:Inspection;onClose:()=>void;onImport:(body:unknown)=>void;busy:boolean}) {
  const initial=inspection.sheets.find(s=>s.name===inspection.suggestedSheet)!;
  const [sheets,setSheets]=useState(inspection.sheets),[sheet,setSheet]=useState(initial.name),[header,setHeader]=useState(initial.headerRow);
  const [mapping,setMapping]=useState<ImportMapping>(initialMapping(initial)),[useSaved,setUseSaved]=useState(!!initial.savedProfile);
  const [showHidden,setShowHidden]=useState(false),[confirmHidden,setConfirmHidden]=useState(false),[includeCompanions,setIncludeCompanions]=useState(!!inspection.companions?.length);
  const [remember,setRemember]=useState(false),[profileName,setProfileName]=useState(initial.savedProfile?.name??''),[scanning,setScanning]=useState(false),[error,setError]=useState('');
  const current=sheets.find(s=>s.name===sheet)!;
  const choose=(s:Sheet)=>{setSheet(s.name);setHeader(s.headerRow);setMapping(initialMapping(s));setUseSaved(!!s.savedProfile);setConfirmHidden(false);setRemember(false);setProfileName(s.savedProfile?.name??'');setError('');};
  useEffect(()=>{
    if(header===current.headerRow){setError('');return;}
    if(!Number.isInteger(header)||header<1||header>current.maxRow){setError('Pilih baris header yang tersedia pada sheet.');return;}
    let active=true;
    const timer=setTimeout(async()=>{
      setScanning(true);setError('');
      try{const s=await post<Sheet>(`/imports/${inspection.id}/inspect-sheet`,{sheet,headerRow:header});if(active){setSheets(all=>all.map(old=>old.name===s.name?s:old));setMapping(initialMapping(s));setUseSaved(!!s.savedProfile);}}
      catch(e){if(active)setError((e as Error).message);}
      finally{if(active)setScanning(false);}
    },350);
    return()=>{active=false;clearTimeout(timer);setScanning(false);};
  },[sheet,header,current.headerRow,inspection.id]);
  const problems=mappingProblems(mapping,current.headers);
  if(current.sourceFormat===CIRI_FIX&&!mapping.sequence)problems.push('Petakan kolom NO untuk CIRI FIX.');
  const mappingFields=current.sourceFormat===CIRI_FIX?LETTER_IMPORT_FIELDS.filter(([field])=>!CIRI_UNUSED_IMPORT_FIELDS.has(field)):LETTER_IMPORT_FIELDS;
  const blocked=busy||scanning||header!==current.headerRow||!!error||!!problems.length||(current.hidden&&!confirmHidden)||(remember&&profileName.trim().length<2);
  const sample=(col?:string)=>{const i=current.headers.findIndex(h=>h.column===col);return current.preview.map(r=>i<0?null:r.values[i]).filter(v=>v!==null&&v!=='').slice(0,2).join(' · ')||'Belum ada contoh nilai';};
  return <Modal title="Periksa sumber data" description={inspection.name} wide onClose={onClose} footer={<><span className="muted">Data BA dapat dilengkapi setelah impor</span><Button loading={busy||scanning} disabled={blocked} onClick={()=>onImport({uploadId:inspection.id,sheet,mapping,headerRow:header,includeHidden:confirmHidden,includeCompanions,...(remember?{profileName:profileName.trim()}:{})})}><Check size={16}/> Konfirmasi &amp; impor</Button></>}>
    {inspection.repeated&&<div className="callout warning"><p>File yang sama sudah pernah diimpor. Impor ini membuat batch baru.</p></div>}
    <div className="form-grid"><Field label="Sheet sumber"><select disabled={busy} value={sheet} onChange={e=>choose(sheets.find(s=>s.name===e.target.value)!)}>{sheets.filter(s=>showHidden||!s.hidden).map(s=><option key={s.name}>{s.name}</option>)}</select></Field><Field label="Baris header terakhir" hint="Cuplikan dan pemetaan dibaca ulang saat baris berubah."><input type="number" min="1" max={current.maxRow} disabled={busy} value={Number.isNaN(header)?'':header} onChange={e=>setHeader(e.target.valueAsNumber)}/></Field></div>
    <label className="checkbox-label compact-checkbox"><input type="checkbox" checked={showHidden} onChange={e=>{setShowHidden(e.target.checked);if(!e.target.checked&&current.hidden)choose(sheets.find(s=>!s.hidden)??current);}}/><span>Tampilkan sheet tersembunyi</span></label>
    {current.hidden&&<label className="checkbox-label"><input type="checkbox" checked={confirmHidden} onChange={e=>setConfirmHidden(e.target.checked)}/><span>Saya memahami sheet tersembunyi memerlukan pemetaan serta pemeriksaan terpisah.</span></label>}
    {current.savedProfile&&<div className="callout"><div><strong>Format tersimpan: {current.savedProfile.name}</strong><label className="checkbox-label"><input type="checkbox" checked={useSaved} onChange={e=>{setUseSaved(e.target.checked);setMapping(e.target.checked?initialMapping(current):current.mapping);}}/><span>Gunakan pemetaan tersimpan untuk format ini</span></label><p>Pemetaan mengikuti nama header meskipun urutan kolom berubah.</p></div></div>}
    <div className="callout"><p>Satu kolom tanggal dipakai untuk kedua BA. Nama petugas diisi saat Pemeriksaan Surat.</p></div>
    {!mapping.startDate&&<div className="callout warning"><p>{current.ambiguous?.startDate?.length?'Ada beberapa kolom tanggal. Pilih satu kolom tanggal BA pada pemetaan.':'Pemetaan tanggal BA belum dipilih. Jika tanggal ada pada sheet ini, pilih kolomnya pada pemetaan.'}</p></div>}
    {error&&<p className="error-text" role="alert">{error}</p>}
    <details className="import-advanced" open={problems.length>0||!mapping.startDate||undefined}><summary>Periksa atau ubah pemetaan kolom</summary><p className="muted small">Variasi nama kolom dikenali otomatis. Cocokkan pilihan dengan contoh nilainya.</p><div className="mapping-grid">{mappingFields.map(([key,label])=><Field key={key} label={label+(REQUIRED_IMPORT_FIELDS.some(f=>f===key)?' *':'')} hint={(current.ambiguous?.[key]&&!mapping[key]?`Kolom yang cocok ${current.ambiguous[key]!.join(', ')}. `: '')+sample(mapping[key])}><select disabled={busy||scanning} value={mapping[key]??''} onChange={e=>{setMapping(m=>({...m,[key]:e.target.value}));setUseSaved(false);}}><option value="">Tidak tersedia</option>{current.headers.map(h=><option key={h.column} value={h.column}>{h.column} — {h.label}</option>)}</select></Field>)}</div>{problems.length>0&&<ul className="error-text">{problems.map(p=><li key={p}>{p}</li>)}</ul>}</details>
    <label className="checkbox-label"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/><span>Simpan pemetaan untuk unggahan berikutnya pada akun saya</span></label>{remember&&<Field label="Nama format impor"><input maxLength={100} value={profileName} onChange={e=>setProfileName(e.target.value)} placeholder="Contoh: WO unit saya"/></Field>}
    {!!inspection.companions?.length&&<label className="checkbox-label"><input type="checkbox" checked={includeCompanions} onChange={e=>setIncludeCompanions(e.target.checked)}/><span>Sertakan isian dari {inspection.companions.map(c=>c.name).join(' dan ')}. Data dicocokkan dengan NO WO; rincian aktiva tetap perlu diperiksa.</span></label>}
    <h3 className="mapping-heading">Cuplikan sheet</h3><div className="table-scroll source-preview"><table><thead><tr><th>Baris</th>{current.headers.slice(0,6).map(h=><th key={h.column}>{h.label}</th>)}</tr></thead><tbody>{current.preview.slice(0,4).map(r=><tr key={r.row}><td>{r.row}</td>{r.values.slice(0,6).map((v,i)=><td key={i}>{String(v??'—')}</td>)}</tr>)}</tbody></table></div>
  </Modal>;
}
