import type {Template} from '../shared/domain.ts';
import type {TemplateRow,LetterLayout} from '../shared/templates.ts';
import {hash} from './store.ts';
export function editableTemplate(template:Template):Template {
 if(template.layout)return template;
 const rows:TemplateRow[]=[];let index=0;
 const add=(text:string,bold=false,align:'left'|'center'|'right'='left',height=15)=>rows.push({height,cells:[{id:'B'+(++index),text,x:0,width:1,bold,align,size:10}]});
 add('{{perusahaan}}',true);add('{{unit_induk}}',true);add('{{up3}} - ULP {{ulp}}',true);add('',false,'left',10);add(template.title,true,'center');if(template.kind==='stop')add('( S T O P )',true,'center');add('No. : {{nomor_surat}}');add('WO : {{nomor_wo}}');add('Pada hari ini, {{tanggal_terbilang}}, bertempat di {{kantor}}, {{up3}} - ULP {{ulp}}.');add('Kami yang bertanda tangan di bawah ini:');
 if(template.kind==='pt'){
  add('{{jabatan_pengoperasian}} pada {{perusahaan}}, {{unit_induk}}, {{up3}} - ULP {{ulp}}.');
  add('Telah melakukan Pengoperasian Jaringan Aset Distribusi di wilayah {{perusahaan}}, {{up3}} - ULP {{ulp}}, untuk pekerjaan {{pekerjaan}} ({{nama_pelanggan}}).');
  add('Adapun volume fisik yang terpasang atas aktiva-aktiva adalah sebagai berikut:');
 }else{
  add('I. {{nama_pihak_pertama}} : {{jabatan_pihak_pertama}} pada {{perusahaan}}, {{up3}} - ULP {{ulp}}, selanjutnya disebut PIHAK PERTAMA.');
  add('II. {{nama_pihak_kedua}} : {{jabatan_pihak_kedua}} pada {{perusahaan}}, {{up3}} - ULP {{ulp}}, selanjutnya disebut PIHAK KEDUA.');
  add('Telah mengadakan Serah Terima Operasi Pengusahaan (STOP) bagian pekerjaan {{pekerjaan}} ({{nama_pelanggan}}) pada {{perusahaan}}, {{up3}} - ULP {{ulp}}.');
  add('1. PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA dan PIHAK KEDUA menerima dari PIHAK PERTAMA atas aktiva-aktiva:');
 }
 add('{{aktiva}}');add('Pelaksana : {{pelaksana}}');
 if(template.kind==='stop'){
  add('No. SP/SPK : {{nomor_spk}}');add('Termasuk segala hak dan kewajiban serta tanggung jawab atas pengelolaan pengusahaan dan pemanfaatannya secara rutin aktiva tersebut.');
  add('2. Pada Berita Acara Serah Terima Operasi Pengusahaan (STOP) ini dilampirkan percobaan pemasukan tegangan dengan referensi {{referensi_pt}}.');
  add('Demikian Berita Acara Serah Terima Operasi Pengusahaan (STOP) ini dibuat dengan sebenarnya dan ditandatangani pada hari, tanggal, dan tempat tersebut di atas dalam rangkap 4 (empat).');
 }else add('Demikian Berita Acara Pemasukkan Tegangan ini dibuat dengan sebenarnya dan ditandatangani pada hari, tanggal, dan tempat tersebut di atas.');
 add('{{kota}}, {{tanggal_ba}}',false,'right');
 if(template.kind==='pt'){add('Yang membuat',false,'right');add('',false,'left',40);add('{{nama_pembuat}}',true,'right');add('{{jabatan_pembuat}}',false,'right');}
 else {rows.push({height:18,cells:[{id:'sign-label1',text:'Yang Menyerahkan / PIHAK KESATU',x:0,width:.48,align:'center',size:10},{id:'sign-label2',text:'Yang Menerima / PIHAK KEDUA',x:.52,width:.48,align:'center',size:10}]},{height:40,cells:[]},{height:16,cells:[{id:'sign-name1',text:'{{nama_pihak_pertama}}\n{{jabatan_pihak_pertama}}',x:0,width:.48,align:'center',size:10},{id:'sign-name2',text:'{{nama_pihak_kedua}}\n{{jabatan_pihak_kedua}}',x:.52,width:.48,align:'center',size:10}]});}
 const layout:LetterLayout={format:'builtin',sourceName:'Salinan format bawaan '+template.kind.toUpperCase(),sourceHash:hash(JSON.stringify(rows)),rows,warnings:['Salinan untuk editor menggunakan layout teks/tabel. Rincian aktiva memuat jenis yang terpasang. Periksa PDF dummy sebelum mengganti versi bawaan.']};
 return {...template,layout};
}
