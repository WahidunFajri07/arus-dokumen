import type {Kind,Supplement,Template,Mode} from './domain.ts';
import {isSignerName} from './letter-data.ts';

// Signer names can be entered even when they are left blank for publication.
export const DOCUMENT_FIELDS:Record<Kind,readonly (readonly [keyof Supplement,string])[]> = {
  pt:[['datePT','Tanggal BA Pemasukan Tegangan'],['numberPT','Nomor BA Pemasukan Tegangan'],['makerName','Nama pembuat'],['makerTitle','Jabatan pembuat'],['supervisorTitle','Jabatan pengoperasian']],
  stop:[['dateSTOP','Tanggal BA STOP'],['numberSTOP','Nomor BA STOP'],['party1Name','Nama pihak pertama'],['party1Title','Jabatan pihak pertama'],['party2Name','Nama pihak kedua'],['party2Title','Jabatan pihak kedua']],
};

export function templateFields(template:Template|undefined,kind:Kind):Set<string> {
  if(template?.layout)return new Set([...template.layout.rows.flatMap(r=>r.cells.map(c=>c.text)).join('\n').matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(m=>m[1]));
  return new Set(['perusahaan','unit_induk','up3','ulp','kantor','kota','nomor_wo','nama_pelanggan','pekerjaan','pelaksana','nomor_surat','tanggal_ba','aktiva',...(kind==='pt'?['nama_pembuat','jabatan_pembuat','jabatan_pengoperasian']:['nama_pihak_pertama','jabatan_pihak_pertama','nama_pihak_kedua','jabatan_pihak_kedua','nomor_spk','referensi_pt'])]);
}
export function documentFields(template:Template|undefined,kind:Kind,mode:Mode):readonly (readonly [keyof Supplement,string])[] {
  const used=templateFields(template,kind);
  return [...DOCUMENT_FIELDS[kind].filter(([field])=>field!=='supervisorTitle'||used.has('jabatan_pengoperasian')),
    ...(used.has('nomor_spk')?[['spkFull','Nomor SP/SPK lengkap'] as const]:[]),
    ...(used.has('referensi_pt')&&mode==='stop'?[['attachmentReference','Referensi BA Pemasukan Tegangan'] as const]:[])];
}
export function letterFields(templates:Template[],mode:Mode):(keyof Supplement)[] {
  const kinds:Kind[]=mode==='paket'?['pt','stop']:[mode];
  return [...new Set(kinds.flatMap(kind=>documentFields(templates.find(t=>t.kind===kind),kind,mode).map(([field])=>field)))];
}
export function requiredLetterFields(templates:Template[],mode:Mode):(keyof Supplement)[] {
  return letterFields(templates,mode).filter(field=>!isSignerName(field));
}
export function signerFields(mode:Mode):(keyof Supplement)[] {
  const kinds:Kind[]=mode==='paket'?['pt','stop']:[mode];
  return kinds.flatMap(kind=>DOCUMENT_FIELDS[kind].map(([field])=>field).filter(isSignerName));
}
