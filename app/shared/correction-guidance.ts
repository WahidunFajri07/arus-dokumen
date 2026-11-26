import {allowsNoInstalledAssets,ciriNumber,usesCiriSource} from './ciri-fix.ts';
import {text,type Issue,type Mode,type SourceField,type Supplement,type WorkView} from './domain.ts';
import {IMPORT_FIELDS,type ImportField,type ImportMapping} from './import-mapping.ts';
import {hasAssetEvidence,sourceTransformers,unresolvedAssetTypes} from './asset-scope.ts';
import {supplementSource} from './supplement-source.ts';

type Detail={label:string;value:string};
type Guidance={instruction:string;details:Detail[]};
export const correctionFieldLabel=(field:string)=>IMPORT_FIELDS.find(([key])=>key===field)?.[1]??field;
const sourceVolumes=['jtr','jtm','trafo50','trafo100','trafo160','trafo250'] as const;
const transformerSummary=(transformers:{quantity:number;capacity:number}[])=>transformers.map(({quantity,capacity})=>`${quantity} × ${capacity} kVA`).join(', ')||'Belum ada rincian';
export const ciriSourceForLetterField=(work:WorkView,field:string)=>
  (field==='datePT'||field==='numberPT')&&usesCiriSource(work,'pt')||
  (field==='dateSTOP'||field==='numberSTOP')&&usesCiriSource(work,'stop');
export const duplicateWONote=/double\s+wo|wo\s+ganda/i;

const statusChecks:readonly [RegExp,string][]=[
  [/trafo\s+belum/i,'Cocokkan pemasangan trafo di lapangan dengan kapasitas dan jumlah yang tercatat di Aktiva.'],
  [/mutasi|pindah/i,'Periksa lokasi asal dan tujuan mutasi serta peralatan yang masuk lingkup BA ini.'],
  [/nyala\s+sebagian|tiang.*belum/i,'Pastikan bagian yang sudah bertegangan dan bagian yang belum selesai. Cocokkan lingkup serta volume yang boleh dicatat pada BA.'],
  [/\bkurang\b/i,'Periksa apakah kekurangan material atau konstruksi sudah dipenuhi, lalu cocokkan daftar aktiva.'],
  [duplicateWONote,'Cari nomor WO pembanding di data impor atau dokumen WO. Bandingkan lokasi dan uraian pekerjaan sebelum menentukan BA.'],
  [/tambahan/i,'Cocokkan pekerjaan tambahan dengan rincian dan volume realisasi pada Aktiva.'],
  [/sisa.*(tarik|jurusan)/i,'Tentukan penarikan yang sudah selesai dan sisa pekerjaan. Pastikan bagian yang dicatat pada BA sudah bertegangan.'],
  [/\b(?:NYY|TIC)\b.*\bbelum\b/i,'Pastikan kabel yang disebut sudah terpasang dan cocokkan dengan volume jaringan yang dicatat.'],
];

export function correctionGuidance(work:WorkView,issue:Issue,mode:Mode,mapping?:ImportMapping):Guidance {
  const {code,field}=issue;
  const original=work.sourceRaw??work.raw;
  const display=(value:unknown)=>text(value)||'Kosong';
  const raw=(key:SourceField):Detail=>{
    const column=mapping?.[key],cell=column?` · ${column}${work.sourceRow}`:'';
    const before=display(original[key]),after=display(work.raw[key]);
    return {label:`${correctionFieldLabel(key)}${cell}`,value:before===after?before:`Excel ${before} · Nilai saat ini ${after}`};
  };
  const letter=(key:keyof Supplement):Detail=>{
    const source=supplementSource(work,key),current=display(work.supplement[key]);
    const column=mapping?.[key as ImportField];
    const origin=['excel','profile','numbering'].includes(source.kind)?source.label:column?`Pemetaan Excel ${column}${work.sourceRow}`:'';
    return {label:[correctionFieldLabel(key),origin].filter(Boolean).join(' · '),value:source.value&&source.value!==work.supplement[key]?`Nilai awal ${source.value} · Nilai saat ini ${current}`:current};
  };
  const profile={label:'Profil ULP',value:work.profile?.ulp||display(work.raw.ulp)};
  const installed=work.assets.filter(asset=>asset.state==='present');
  const transformers={label:'Trafo di Aktiva',value:transformerSummary(installed.flatMap(asset=>asset.transformers??[]))};
  const relevantVolumes=sourceVolumes.filter(key=>text(work.raw[key])||text(original[key])||mapping?.[key]).map(raw);
  const action=(instruction:string,...details:Detail[]):Guidance=>({instruction,details});

  if(code==='V-05')return action('Bandingkan lokasi, uraian, dan aktiva dengan baris pembanding. Jika pekerjaan berbeda dan memakai BA terpisah, catat alasannya di Validasi. Koreksi NO WO di Sumber & koreksi jika nomornya salah. Jika penginputan berulang, gunakan satu data yang sudah diverifikasi.',raw('wo'),raw('description'));
  if(code==='V-07'){
    const status=text(work.raw.energization);
    const checks=statusChecks.filter(([pattern])=>pattern.test(status)).map(([,instruction])=>instruction);
    const instruction=checks.length?checks.join(' '):'Cocokkan status sumber dengan kondisi lapangan. Pastikan pekerjaan yang akan diserahterimakan sudah selesai dan bertegangan.';
    return action(`${instruction} Koreksi status sumber jika keliru atau catat hasilnya di Validasi.`,raw('energization'),...(/trafo/i.test(status)?[transformers]:[]));
  }
  if(code==='V-08')return action('Cocokkan volume nol pada Excel dengan berita acara atau hasil ukur. Lengkapi volume yang benar di Aktiva, lalu jelaskan dasar pemeriksaan di Validasi.',...relevantVolumes);
  if(code==='V-13')return action('Cocokkan nomor parsial dengan dokumen SP/SPK. Isi nomor lengkap di Data surat, atau terima dengan alasan jika nomor parsial memang sah.',raw('spkPartial'),letter('spkFull'));
  if(code==='V-14'&&field==='transformers')return action('Bandingkan jumlah unit per kapasitas. Perbaiki jenis gardu, jumlah, atau kapasitas di Aktiva, lalu jelaskan jika selisihnya sesuai realisasi.',{label:'Trafo dari data sumber',value:transformerSummary(sourceTransformers(work.raw))},transformers);
  if(code==='V-14')return action('Cocokkan total SUTR dengan JTR dan total jaringan TM dengan JTM. Perbaiki volume atau satuan di Aktiva, lalu jelaskan selisih yang terverifikasi.',raw('jtr'),raw('jtm'));
  if(code==='V-16')return action('Salin nomor BA Pemasukan Tegangan yang benar ke isian Referensi BA Pemasukan Tegangan pada Data surat.',letter('attachmentReference'),letter('numberPT'));
  if(code==='V-17'||(code==='V-04'&&ciriSourceForLetterField(work,field))){
    const isNumber=field==='numberPT'||field==='numberSTOP';
    const inputs=isNumber?[raw('sequence'),raw('ulp'),raw('startDate'),{label:'Nomor BA menurut Excel',value:ciriNumber(original)||'Belum dapat disusun'}]:[raw('startDate')];
    return action('Periksa nilai dan pemetaan kolom pada baris Excel ini. Jika sumber atau pemetaannya keliru, perbaiki saat impor. CIRI FIX mengambil nilai ini dari Excel.',...inputs,letter(field as keyof Supplement));
  }
  if(code==='V-11'){
    if(field==='documentDates')return action('Cocokkan tanggal kedua BA dengan tanggal kejadian. Koreksi di Data surat atau jelaskan pengecualian di Validasi.',letter('datePT'),letter('dateSTOP'));
    if(field==='startDate'||field==='endDate'||field==='workDates')return action('Periksa format tanggal dan urutan periode pekerjaan di Excel.',...(field==='workDates'?[raw('startDate'),raw('endDate')]:[raw(field)]));
    return action(ciriSourceForLetterField(work,field)?'Periksa format tanggal dan pemetaan pada baris Excel.':'Cocokkan dengan tanggal kejadian, lalu isi tanggal yang valid di Data surat.',letter(field as keyof Supplement));
  }
  if(code==='V-12'){
    if(field==='profile')return action('Minta Admin melengkapi dan mengesahkan identitas serta masa berlaku profil ULP di Template & master.',profile);
    const signature=field==='maker'?['makerName','makerTitle','datePT'] as const:field==='party1'?['party1Name','party1Title','dateSTOP'] as const:field==='party2'?['party2Name','party2Title','dateSTOP'] as const:undefined;
    const details=signature?signature.map(letter):[letter(field as keyof Supplement)];
    const period=work.profile?`${display(work.profile.validFrom)} sampai ${display(work.profile.validUntil)}`:'Belum tersedia';
    return action('Cocokkan tanggal BA dengan masa berlaku profil dan penugasan. Perbarui isian sesuai dokumen atau minta Admin mengesahkan penugasan yang berlaku.',profile,{label:'Masa berlaku profil',value:period},...details);
  }
  if(field.startsWith('template:'))return action('Pilih template aktif yang sesuai di Template untuk proses ini, atau minta Admin mengaktifkannya melalui Template & master.');
  if(field==='assetCoverage')return action('Bandingkan aktiva terpasang dengan baris yang tersedia di template. Pilih template yang memuat aktiva tersebut atau minta Admin menambah isian aktiva.',{label:'Aktiva terpasang',value:installed.map(asset=>asset.type).join(', ')||'Belum tercatat'});
  if(field==='units')return action('Minta Admin mencocokkan satuan dan pemetaan jaringan dengan workbook, lalu konfirmasi satuan pada profil ULP.',profile,raw('jtr'),raw('jtm'));
  if(field==='assetVolume'){
    const instruction=allowsNoInstalledAssets(work,mode)&&!hasAssetEvidence(work)
      ? 'Jika realisasi memang tanpa aktiva, buka Aktiva, centang pernyataan tidak ada aktiva terpasang, lalu simpan. Jika ada, catat jenis dan volume yang terverifikasi.'
      : 'Cocokkan dengan realisasi. Untuk aktiva yang terpasang, isi jenis, volume, dan satuan di Aktiva, lalu konfirmasi daftar.';
    return action(instruction,...relevantVolumes);
  }
  if(field==='assets'){
    const unresolved=unresolvedAssetTypes(work);
    return action('Periksa aktiva yang relevan, isi rincian untuk yang terpasang, lalu centang dan simpan konfirmasi kelengkapan.',...(unresolved.length?[{label:'Aktiva belum terverifikasi',value:unresolved.join(', ')}]:[]));
  }
  if(field==='gardu')return action('Cocokkan jenis gardu yang terpasang dan jumlah trafo tiap kapasitas. Masukkan hasilnya pada Aktiva.',...relevantVolumes.filter(item=>item.label.startsWith('TRAFO')));
  if(field==='jtm'&&code==='V-10')return action('Cocokkan jenis jaringan TM di lapangan, lalu alokasikan volumenya ke SUTM, SKTM, atau SLTM INDOOR pada Aktiva.',raw('jtm'));
  const asset=work.assets.find(item=>item.type===field);
  if(asset){
    const detail={label:asset.type,value:`Volume ${display(asset.quantity)} · Satuan ${display(asset.unit)}`};
    if(code==='V-09')return action('Periksa volume realisasi dan satuannya. Isi volume valid pada Aktiva sesuai hasil ukur.',detail);
    if(issue.message.startsWith('Satuan'))return action('Isi satuan sesuai daftar realisasi pada tab Aktiva.',detail);
    return action('Cocokkan jumlah dan kapasitas trafo dengan rincian pemasangan. Lengkapi rincian gardu pada tab Aktiva.',detail,{label:'Trafo pada gardu ini',value:transformerSummary(asset.transformers??[])});
  }
  if(Object.hasOwn(work.raw,field))return action('Cocokkan nilai dengan Excel atau dokumen pendukung. Simpan nilai yang benar beserta alasannya melalui Sumber & koreksi.',raw(field as SourceField));
  if(Object.hasOwn(work.supplement,field))return action('Periksa nilai pada Excel atau dokumen pendukung, lalu lengkapi isian yang sesuai pada Data surat.',letter(field as keyof Supplement));
  return action('Cocokkan temuan dengan baris sumber dan dokumen realisasi. Perbarui data terkait atau catat hasil pemeriksaannya.');
}
