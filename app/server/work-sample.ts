import * as XLSX from 'xlsx';

export const workSampleName='FORM_BA_STOP_DUMMY_10_BARIS.xlsx';

const units=[['CIREBON KOTA','CIKO'],['CILIMUS','CLM'],['KUNINGAN','KNG'],['CILEDUG','CLD'],['SUMBER','SBR']];
const scenarios=[
  ['PENARIKAN SUTR',.120,0,'',0],
  ['PENARIKAN SUTM DAN GARDU PORTAL',0,.180,'Gardu Portal',100],
  ['PENARIKAN SUTM DAN GARDU CANTOL',.075,.220,'Gardu Cantol',50],
  ['PERLUASAN SUTR',.250,0,'',0],
  ['UPRATING TRAFO GARDU PORTAL',0,0,'Gardu Portal',160],
  ['PENARIKAN SUTM SUTR DAN GARDU PORTAL',.150,.300,'Gardu Portal',250],
  ['PENARIKAN SKTM DAN GARDU TEMBOK',0,.100,'Gardu Tembok',100],
  ['PERLUASAN SUTR DAN BOX APP',.185,0,'',0],
  ['UPRATING TRAFO GARDU CANTOL',0,0,'Gardu Cantol',160],
  ['PENARIKAN SUTR',.090,0,'',0],
] as const;

function dateInFebruary(day:number) {
  return `2026-02-${String(day).padStart(2,'0')}`;
}

export function workSampleWorkbook():Buffer {
  const main:(string|number|null)[][]=[
    ['DATA DUMMY - 10 PEKERJAAN FIKTIF'],
    ['Seluruh pekerjaan dan identitas pada contoh ini adalah simulasi.'],
    ['DATA PEKERJAAN SIMULASI',null,null,'JTR','JTM','RINCIAN TRAFO',null,null,null,null,null,null,null,null,null,null,null,'NYALA'],
    ['NO','ULP','NAMA PELANGGAN DARI RAB',null,null,'TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250','JENIS KR','NO WO','NO SPK (HANYA ANGKA)','PENGAWAS UP3','VENDOR','TANGGAL AWAL','TANGGAL AKHIR','PEKERJAAN',null],
    ['JUMLAH'],
  ];
  const letters:(string|number)[][]=[
    ['DATA SURAT DUMMY'],
    ['Isian berita acara untuk latihan.'],
    ['NO WO','TANGGAL BA PEMASUKAN','NOMOR BA PEMASUKAN','TANGGAL BA STOP','NOMOR BA STOP','NOMOR SP/SPK LENGKAP','NAMA PEMBUAT','JABATAN PEMBUAT','NAMA PIHAK PERTAMA','JABATAN PIHAK PERTAMA','NAMA PIHAK KEDUA','JABATAN PIHAK KEDUA','JABATAN PENGOPERASIAN','TEMPAT BA','KOTA'],
  ];
  const assets:(string|number)[][]=[
    ['RINCIAN AKTIVA DUMMY'],
    ['Volume jaringan dalam KMS, gardu dalam SET, dan kapasitas dalam kVA.'],
    ['NO WO','SUTR (KMS)','SUTM (KMS)','SKTM (KMS)','SLTM INDOOR','JENIS GARDU','GARDU (SET)','JUMLAH TRAFO','KAPASITAS (kVA)','BOX APP (SET)','AKTIVA LAIN','KETERANGAN'],
  ];

  for(const [index,[work,jtr,jtm,substation,capacity]] of scenarios.entries()) {
    const sequence=index+1;
    const [unit,code]=units[index%units.length];
    const label=String(sequence).padStart(2,'0');
    const documentNumber=String(sequence).padStart(3,'0');
    const wo=`DUMMY-WO-2026-${documentNumber}`;
    const start=index*2+1;
    const underground=sequence===7;
    const description=`${work} DUMMY`;
    const category=[jtr?'SUTR':'',jtm?(underground?'SKTM':'SUTM'):'',substation?'GARDU':''].filter(Boolean).join(', ');
    main.push([sequence,unit,`PELANGGAN DUMMY ${label}`,jtr,jtm,...[50,100,160,250].map(kva=>Number(capacity===kva)),category,wo,900000+sequence,`PENGAWAS DUMMY ${label}`,`PT VENDOR DUMMY ${label}`,dateInFebruary(start),dateInFebruary(start+5),description,'SELESAI DAN NYALA']);
    letters.push([wo,dateInFebruary(start+6),`${documentNumber}.BA.PT/DUMMY-${code}/II/2026`,dateInFebruary(start+7),`${documentNumber}.BA.STOP/DUMMY-${code}/II/2026`,`DUMMY/SPK/${documentNumber}/II/2026`,`PEMBUAT DUMMY ${code}`,'TL Teknik DUMMY',`PIHAK SATU DUMMY ${code}`,'Manajer ULP DUMMY',`PIHAK DUA DUMMY ${code}`,'Supervisor Distribusi DUMMY','Supervisor Distribusi DUMMY',`Kantor Simulasi DUMMY ${code}`,'Kota Simulasi DUMMY']);
    assets.push([wo,jtr,underground?0:jtm,underground?jtm:0,0,substation||'Tidak berlaku',Number(!!substation),Number(!!substation),capacity,Number(sequence===8),'Tidak berlaku',description]);
  }
  main.push(['TOTAL']);

  const workbook=XLSX.utils.book_new();
  const data=XLSX.utils.aoa_to_sheet(main);
  data['!merges']=['A1:R1','A2:R2','A3:C3','D3:D4','E3:E4','F3:I3','R3:R4'].map(XLSX.utils.decode_range);
  XLSX.utils.book_append_sheet(workbook,data,'DATA DUMMY');
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(letters),'DATA SURAT');
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(assets),'AKTIVA DUMMY');
  return XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}) as Buffer;
}
