import * as XLSX from 'xlsx';
import {sampleLines} from '../../server/master-samples.ts';
import {workSampleWorkbook} from '../../server/work-sample.ts';

export function legacyWorkWorkbook(): Buffer {
  const book=XLSX.utils.book_new();
  const units=['CIREBON KOTA','CILIMUS','KUNINGAN','CILEDUG','SUMBER'];
  const rows=[
    ['DATA UJI IMPOR'],
    ['Seluruh pekerjaan dalam fixture ini fiktif.'],
    ['DATA PEKERJAAN',null,null,'JTR','JTM','RINCIAN TRAFO',null,null,null,null,null,null,null,null,null,null,null,'NYALA'],
    ['NO','ULP','NAMA PELANGGAN DARI RAB',null,null,'TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250','JENIS KR','NO WO','NO SPK (HANYA ANGKA)','PENGAWAS UP3','VENDOR','TANGGAL AWAL','TANGGAL AKHIR','PEKERJAAN',null],
    ['JUMLAH'],
    ...Array.from({length:346},(_,index)=>{
      const sequence=260001+index;
      const wo=index===32||index===33?'260037':String(sequence>=260037?sequence+1:sequence);
      const noVolume=index===50||(index>=80&&index<88);
      const status=index>=50&&index<62?'PERLU PEMERIKSAAN':'SELESAI DAN NYALA';
      return [index+1,units[index%units.length],'PELANGGAN DUMMY '+(index+1),noVolume?0:0.12,index===0?0.19766666666666666:0,0,0,0,0,'JARINGAN',wo,'123','PENGAWAS DUMMY','PT VENDOR DUMMY',46024,46054,'PEKERJAAN JARINGAN DUMMY',status];
    }),
    ['TOTAL'],
  ];
  const main=XLSX.utils.aoa_to_sheet(rows);
  main['!merges']=['D3:D4','E3:E4','F3:I3','R3:R4'].map(range=>XLSX.utils.decode_range(range));
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['DETAIL INTERNAL'],['Bukan sheet pekerjaan']]),'Sheet1');
  XLSX.utils.book_append_sheet(book,main,'Sheet1 (2)');
  XLSX.utils.book_set_sheet_visibility(book,'Sheet1',1);
  return XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer;
}

export function legacyTemplateWorkbook(): Buffer {
  const book=XLSX.read(workSampleWorkbook(),{type:'buffer'});
  const sheet=XLSX.utils.aoa_to_sheet(sampleLines('pt').map(line=>[line]));
  XLSX.utils.sheet_add_aoa(sheet,sampleLines('stop').map(line=>[line]),{origin:'A57'});
  XLSX.utils.sheet_add_aoa(sheet,[[{t:'e',v:23}]],{origin:'F84'});
  XLSX.utils.book_append_sheet(book,sheet,'BASTOP CAB');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['PETUNJUK DATA DUMMY']]),'PETUNJUK');
  return XLSX.write(book,{type:'buffer',bookType:'biff8'}) as Buffer;
}

export function cirebonTemplateWorkbook(): Buffer {
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([['PT PLN (PERSERO)'],['DISTRIBUSI JAWA BARAT'],['UP3 CIREBON']]);
  const cells={
    A5:'BERITA ACARA PEMASUKKAN TEGANGAN',A7:'No.',C7:'001.BA.STOP/ULP/I/2026',M7:'format isinya ->',
    A9:'Pada hari ini,',G9:0,A10:'Kantor Uji',A22:'S U T M',A23:'S U T R',A24:'P M C B',A25:'P H B T M',
    A26:'Gardu Cantol',A27:'Gardu Portal',A28:'Gardu Tembok',A29:'BOX APP 3 FASA',A30:'Pelaksana',
    J37:'Yang membuat',J43:'(____________________)',J44:'TL .Teknik',
    A57:'PT PLN (PERSERO)',A58:'DISTRIBUSI JAWA BARAT',A59:'UP3 CIREBON',
    A61:'BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN',A62:'( S T O P )',A63:'No.',C63:'001.BA.STOP/ULP/I/2026',
    A65:'Pada hari ini,',A66:'di Kantor Uji',A81:'S U T M',A82:'S K T M',A83:'S L T M INDOOR',A84:'Gardu Cantol',
    A87:'S U T R',A88:'Pelaksana',A89:'No. SP/SPK',C100:'Yang Menyerahkan',I100:'Yang Menerima',
    C105:'(_________________)',I105:'(_________________)',C106:'MANAJER ULP',I106:'ASMAN JARINGAN',
  };
  for(const [origin,value] of Object.entries(cells))XLSX.utils.sheet_add_aoa(sheet,[[value]],{origin});
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['PETUNJUK']]),'Petunjuk');
  XLSX.utils.book_append_sheet(book,sheet,'Formulir');
  return XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer;
}
