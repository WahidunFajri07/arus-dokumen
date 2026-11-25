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
