import { SOURCE_FIELDS } from './domain.ts';
import type { SourceField, Supplement } from './domain.ts';

export const SUPPLEMENT_FIELDS = [
  ['datePT','Tanggal BA Pemasukan'], ['dateSTOP','Tanggal BA STOP'],
  ['numberPT','Nomor BA Pemasukan'], ['numberSTOP','Nomor BA STOP'],
  ['spkFull','Nomor SP/SPK lengkap'], ['makerName','Nama pembuat'], ['makerTitle','Jabatan pembuat'],
  ['party1Name','Nama pihak pertama'], ['party1Title','Jabatan pihak pertama'],
  ['party2Name','Nama pihak kedua'], ['party2Title','Jabatan pihak kedua'],
  ['supervisorTitle','Jabatan pengoperasian'], ['attachmentReference','Referensi BA Pemasukan Tegangan'],
] as const satisfies readonly (readonly [keyof Supplement,string])[];
export const IMPORT_FIELDS = [...SOURCE_FIELDS,...SUPPLEMENT_FIELDS];
export const LETTER_IMPORT_FIELDS = IMPORT_FIELDS.filter(([field])=>!['endDate','datePT','dateSTOP','makerName','party1Name','party2Name'].includes(field));
export type ImportField = SourceField | typeof SUPPLEMENT_FIELDS[number][0];
export type ImportMapping = Partial<Record<ImportField,string>>;
export const REQUIRED_IMPORT_FIELDS = ['wo','ulp'] as const;
export type ImportHeader = {column:string;label:string};
export const normalizeHeader = (v:string) => v.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
const aliases:Partial<Record<ImportField,string[]>> = {
  wo:['NOMOR WO','WORK ORDER','WO','NO. WORK ORDER'], customer:['NAMA PELANGGAN','PELANGGAN','CUSTOMER'],
  ulp:['UNIT LAYANAN PELANGGAN','UNIT ULP'],vendor:['PELAKSANA','NAMA VENDOR'],
  description:['URAIAN PEKERJAAN','DESKRIPSI PEKERJAAN'],sequence:['NOMOR','NO URUT'],
  spkPartial:['NO SPK','NOMOR SPK PARSIAL'],supervisor:['PENGAWAS','NAMA PENGAWAS UP3'],
  startDate:['TANGGAL','TGL','TANGGAL BA','TGL BA','TANGGAL AWAL','TANGGAL MULAI','TGL AWAL','TANGGAL BA PT','TANGGAL BA PEMASUKAN','TANGGAL BA PEMASUKAN TEGANGAN','TANGGAL BA STOP'],endDate:['TANGGAL SELESAI','TGL AKHIR'],energization:['STATUS NYALA','STATUS PEKERJAAN'],
  datePT:['TANGGAL BA PT','TANGGAL BA PEMASUKAN TEGANGAN'],numberPT:['NOMOR BA PT','NOMOR BA PEMASUKAN TEGANGAN'],
  makerName:['NAMA PEMBUAT / TL TEKNIK'],
};
export function headerMatches(field:ImportField,label:string) {
  const expected=IMPORT_FIELDS.find(([key])=>key===field)![1];
  return [expected,...aliases[field]??[]].some(v=>normalizeHeader(v)===normalizeHeader(label));
}
export function suggestMapping(headers:ImportHeader[]) {
  const mapping:ImportMapping={},ambiguous:Partial<Record<ImportField,string[]>>={};
  for(const [field] of LETTER_IMPORT_FIELDS) {
    const matches=headers.filter(h=>headerMatches(field,h.label));
    if(matches.length===1)mapping[field]=matches[0].column;
    else if(matches.length>1)ambiguous[field]=matches.map(h=>h.column);
  }
  return {mapping,ambiguous};
}
export function mappingProblems(mapping:ImportMapping,headers:ImportHeader[]) {
  const problems:string[]=[],used=new Set<string>();
  for(const field of REQUIRED_IMPORT_FIELDS)if(!mapping[field])problems.push(`${IMPORT_FIELDS.find(([key])=>key===field)![1]} wajib dipetakan.`);
  for(const [field,column] of Object.entries(mapping)) {
    if(!IMPORT_FIELDS.some(([key])=>key===field))problems.push(`Field ${field} tidak dikenal.`);
    if(!column)continue;
    if(!headers.some(h=>h.column===column))problems.push(`Kolom ${column} tidak tersedia pada sheet.`);
    if(used.has(column))problems.push(`Kolom ${column} dipakai lebih dari satu field.`);
    used.add(column);
  }
  return problems;
}
