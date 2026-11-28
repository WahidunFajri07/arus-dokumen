'use client';
import {useId} from 'react';
import type {Mode,Supplement,WorkView} from '../../shared/domain';
import {supplementSource} from '../../shared/supplement-source';
import {usesCiriSource} from '../../shared/ciri-fix';
import {isLetterDate,isSignerName} from '../../shared/letter-data';
import {signerFields} from '../../shared/document-fields';

const fields:[keyof Supplement,string,string?][]=[['datePT','Tanggal pemasukan tegangan','date'],['numberPT','Nomor BA Pemasukan Tegangan'],['dateSTOP','Tanggal BA STOP','date'],['numberSTOP','Nomor BA STOP'],['supervisorTitle','Jabatan yang menyatakan pengoperasian'],['makerName','Nama pembuat / TL Teknik'],['makerTitle','Jabatan pembuat'],['party1Name','Nama pihak pertama'],['party1Title','Jabatan pihak pertama'],['party2Name','Nama pihak kedua'],['party2Title','Jabatan pihak kedua'],['spkFull','Nomor SP/SPK lengkap'],['attachmentReference','Referensi BA Pemasukan Tegangan (STOP terpisah)']];
export function SupplementFields({record,values,mode,disabled,onChange}:{record:WorkView;values:Supplement;mode:Mode;disabled:boolean;onChange:(key:keyof Supplement,value:string)=>void}) {
  const prefix=useId();
  const sharedCiri=mode==='paket'&&usesCiriSource(record,'pt')&&usesCiriSource(record,'stop');
  const optionalNames=signerFields(mode);
  const visible=fields.filter(([key])=>record.requiredSupplementFields?record.requiredSupplementFields.includes(key)||optionalNames.includes(key):mode==='paket'||(mode==='pt'?!['dateSTOP','numberSTOP','party1Name','party1Title','party2Name','party2Title','spkFull','attachmentReference'].includes(key):!['datePT','numberPT','makerName','makerTitle','supervisorTitle'].includes(key)))
    .filter(([key])=>!(mode==='paket'&&key==='dateSTOP')&&!(sharedCiri&&key==='numberSTOP'));
  return <div className="letter-data-table"><div className="letter-data-head"><span>Data surat</span><span>Nilai awal / sumber</span><span>Nilai untuk surat</span></div>{visible.map(([key,defaultLabel,type])=>{
    const source=supplementSource(record,key),changed=values[key]!==source.value;
    const locked=isLetterDate(key)||key==='numberPT'&&usesCiriSource(record,'pt')||key==='numberSTOP'&&usesCiriSource(record,'stop');
    const manualName=isSignerName(key);
    const label=key==='spkFull'&&usesCiriSource(record,'stop')?'Nomor SP/SPK':mode==='paket'&&key==='datePT'?'Tanggal kedua BA':sharedCiri&&key==='numberPT'?'Nomor kedua BA':key==='makerName'?'Nama pembuat':defaultLabel;
    const original=type==='date'&&/^\d{4}-\d{2}-\d{2}$/.test(source.value)?source.value.split('-').reverse().join('/'):source.value;
    return <div key={key} className={'letter-data-row'+(changed?' letter-data-changed':'')} data-field={key}>
      <label htmlFor={prefix+key}>{label}{changed&&!manualName&&!locked&&<small className="letter-data-status">{source.value?'Diubah':'Diisi'}</small>}</label>
      <div className="letter-data-original"><strong>{manualName?'Opsional':original||'Belum tersedia'}</strong><small>{manualName?'Diisi manual atau lewat Isi data yang sama sekaligus':source.label}</small>{changed&&!locked&&!manualName&&<button type="button" className="text-button" disabled={disabled} aria-label={`Gunakan nilai awal ${label}`} onClick={()=>onChange(key,source.value)}>Gunakan nilai awal</button>}</div>
      <div className="letter-data-input"><span className="letter-data-mobile-label">Nilai untuk surat</span><input id={prefix+key} aria-label={label} disabled={disabled} readOnly={locked} type={type??'text'} maxLength={800} value={values[key]} onChange={e=>onChange(key,e.target.value)} placeholder={manualName?'Masukkan nama petugas':type==='date'?undefined:'Isi sesuai dokumen resmi'}/></div>
    </div>;
  })}</div>;
}
