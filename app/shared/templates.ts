export type TemplateCell={id:string;text:string;x:number;width:number;bold?:boolean;italic?:boolean;underline?:boolean;align?:'left'|'center'|'right';size?:number};
export type TemplateRow={height:number;cells:TemplateCell[]};
import {originalLayoutKind} from './original-layouts.ts';
import {CIRI_FORM} from './ciri-fix.ts';
export type LetterLayout={format:'excel'|'docx'|'builtin';sourceName:string;sourceHash:string;sheet?:string;range?:string;titleCellId?:string;rows:TemplateRow[];warnings:string[];fontFamily?:'sans'|'serif'};
export function printedTitleCell(layout:LetterLayout) {
 const cells=layout.rows.flatMap(row=>row.cells);
 return layout.titleCellId?cells.find(cell=>cell.id===layout.titleCellId):cells.find(cell=>/^BERITA\s+ACARA\b/i.test(cell.text.trim()));
}
export function templateSourceMark(template:{title:string;layout?:LetterLayout}) {return originalLayoutKind(template.layout)?'ASLI':/DUMMY|CONTOH_TEMPLATE/i.test(template.title+' '+template.layout?.sourceName)?'DUMMY':undefined;}
export function templateOptionLabel(template:{title:string;kind:'pt'|'stop';version:number;layout?:LetterLayout}) {return [templateSourceMark(template),template.title,template.kind==='pt'?'BA PT':'BA STOP','v'+template.version,template.layout?.sourceName||'Bawaan'].filter(Boolean).join(' · ');}
export const TEMPLATE_ASSETS=[['sutm','SUTM'],['sutr','SUTR'],['sktm','SKTM'],['sltm_indoor','SLTM INDOOR'],['gardu_cantol','Gardu Cantol'],['gardu_portal','Gardu Portal'],['gardu_tembok','Gardu Tembok'],['pmcb','PMCB'],['box_app_3_fasa','BOX APP 3 FASA']] as const;
export const MERGE_FIELDS=[
 ['nomor_surat','Nomor surat'],['tanggal_ba','Tanggal BA'],['tanggal_terbilang','Hari dan tanggal terbilang'],
 ['nama_pelanggan','Nama pelanggan'],['pekerjaan','Uraian pekerjaan'],['nomor_wo','Nomor WO'],['pelaksana','Pelaksana / vendor'],['nomor_spk','Nomor SP/SPK'],
 ['perusahaan','Badan usaha'],['unit_induk','Distribusi / unit induk'],['up3','UP3'],['ulp','ULP'],['kantor','Kantor / tempat BA'],['kota','Kota'],
 ['nama_pembuat','Nama pembuat'],['jabatan_pembuat','Jabatan pembuat'],['jabatan_pengoperasian','Jabatan pengoperasian'],
 ['nama_pihak_pertama','Nama pihak pertama'],['jabatan_pihak_pertama','Jabatan pihak pertama'],['nama_pihak_kedua','Nama pihak kedua'],['jabatan_pihak_kedua','Jabatan pihak kedua'],
 ['jabatan_pihak_pertama_kapital', 'Jabatan pihak pertama (huruf kapital)'],
 ['jabatan_pihak_kedua_kapital', 'Jabatan pihak kedua (huruf kapital)'],
 ['aktiva','Seluruh rincian aktiva'],['referensi_pt','Referensi pemasukan tegangan'],
 ...TEMPLATE_ASSETS.flatMap(([key,label])=>[['volume_'+key,'Volume '+label],['rincian_'+key,'Rincian '+label]] as const),
 ...(['cantol','portal','tembok'] as const).map(key=>['kapasitas_gardu_'+key,'Kapasitas gardu '+key] as const),
 ['rincian_phbtm','Rincian PHBTM'],['aktiva_lainnya','Aktiva tambahan di luar format'],
] as const;
export const PROFILE_FIELDS=[['company','Badan usaha'],['division','Distribusi / unit induk'],['up3','UP3'],['office','Kantor / tempat BA'],['city','Kota'],['code','Kode ULP'],['organizationKey','Identitas penerbit']] as const;
export function templateProblems(layout:LetterLayout,kind:'pt'|'stop') {
 const content=layout.rows.flatMap(r=>r.cells.map(c=>c.text)).join('\n');
 const found=[...content.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(m=>m[1]);
 const known=new Set<string>(MERGE_FIELDS.map(f=>f[0]));
 const original=originalLayoutKind(layout)===kind;
 const ciri=layout.format==='builtin'&&layout.sourceName===CIRI_FORM;
 const required=['perusahaan','unit_induk','up3',...(ciri?[]:['kantor']),'nomor_surat',...(original?['tanggal_terbilang','aktiva_lainnya']:[]),...(kind==='pt'?['nama_pembuat','jabatan_pembuat']:['nama_pihak_pertama','jabatan_pihak_pertama','nama_pihak_kedua','jabatan_pihak_kedua'])];
 const hasDate=found.includes('tanggal_ba')||found.includes('tanggal_terbilang');
 const hasAssets=found.some(f=>f==='aktiva'||f==='aktiva_lainnya'||f==='rincian_phbtm'||f.startsWith('volume_')||f.startsWith('rincian_'));
 return [...new Set([...found.filter(f=>!known.has(f)).map(f=>`Isian {{${f}}} tidak dikenal.`),...required.filter(f=>!found.includes(f) && !found.includes(f + '_kapital')).map(f=>`Tambahkan {{${f}}}.`),...(!hasDate?['Tambahkan {{tanggal_ba}} atau {{tanggal_terbilang}}.']:[]),...(!hasAssets?['Tambahkan rincian aktiva yang akan dicetak.']:[]),...(layout.titleCellId&&!printedTitleCell(layout)?.text.trim()?['Isi judul cetak di PDF.']:[]),...(/#REF!|#VALUE!|#FORMULA!/.test(content)?['Perbaiki error Excel pada isi template.']:[]),...(content.replace(/\{\{\s*[^{}]+?\s*\}\}/g,'').match(/\{\{|\}\}/)?['Ada penanda isian yang belum ditutup dengan benar.']:[])])];
}
