import {documentFields,templateFields} from './document-fields.ts';
import {assetConfirmationProblems,confirmedNoInstalledAssets} from './asset-scope.ts';
import {unrepresentedAssets} from './template-fit.ts';
import {CIRI_FIX,ciriCompletedWithCableNote,ciriNumber,isCiriSignerName,usesCiriSource} from './ciri-fix.ts';
export type Role = 'operator' | 'reviewer' | 'admin';
export type User = { id: string; name: string; email: string; roles: Role[]; units: string[] };
export type Mode = 'paket' | 'pt' | 'stop';
export type Kind = 'pt' | 'stop';
export const MAX_BATCH_RECORDS = 1000;
export const UNITS = ['CIREBON KOTA', 'CILIMUS', 'KUNINGAN', 'CILEDUG', 'SUMBER'];
export const ASSET_TYPES = ['SUTM', 'SUTR', 'SKTM', 'SLTM INDOOR', 'Gardu Cantol', 'Gardu Portal', 'Gardu Tembok', 'PMCB', 'LBS', 'TP', 'CB', 'VT metering', 'BOX APP 3 FASA'];
export const SOURCE_FIELDS = [
  ['sequence','NO'], ['ulp','ULP'], ['customer','NAMA PELANGGAN DARI RAB'],
  ['jtr','JTR'], ['jtm','JTM'], ['trafo50','TRAFO 50'], ['trafo100','TRAFO 100'],
  ['trafo160','TRAFO 160'], ['trafo250','TRAFO 250'], ['category','JENIS KR'],
  ['wo','NO WO'], ['spkPartial','NO SPK (HANYA ANGKA)'], ['supervisor','PENGAWAS UP3'],
  ['vendor','VENDOR'], ['startDate','TANGGAL AWAL'], ['endDate','TANGGAL AKHIR'],
  ['description','PEKERJAAN'], ['energization','NYALA'],
] as const;
export type SourceField = typeof SOURCE_FIELDS[number][0];
export type RawWork = Record<SourceField, string | number | null>;
export type Asset = { type: string; state: 'unknown' | 'present' | 'na'; quantity: number | null; unit: string; detail: string; transformers?: { quantity: number; capacity: number }[] };
export type VolumeSources = Record<string,{quantity:number;unit:string;display:string}>;
export type Supplement = {
  datePT: string; dateSTOP: string; numberPT: string; numberSTOP: string;
  spkFull: string; supervisorTitle: string; makerName: string; makerTitle: string;
  party1Name: string; party1Title: string; party2Name: string; party2Title: string;
  attachmentReference: string; correctionReason: string;
};
export type SupplementSource={value:string;kind:'excel'|'profile'|'numbering'|'default'|'unavailable'|'existing';label:string};
export type Official = {name:string;title:string;role:'maker'|'party1'|'party2';validFrom:string;validUntil:string};
export type TemplateProfileSuggestion={ulp:string;fields:Record<string,string>;officials:Official[];source:string;warnings:string[]};
export type Profile = { id: string; ulp: string; company: string; division: string; up3: string; office: string; city: string; code: string; organizationKey: string; confirmed: boolean; unitsConfirmed: boolean; version: number; validFrom: string; validUntil: string;officials?:Official[];pendingTemplateSource?:{id:string;version:number} };
export type Template = { id?:string;kind: Kind; title: string; version: number; active: boolean; approvedBy?: string; approvedAt?: string;deleted?:boolean;deletedAt?:string;layout?:import('./templates.ts').LetterLayout;profileSuggestions?:TemplateProfileSuggestion[];basedOnVersion?:number };
export type Review = { reason: string; by: string; at: string; fingerprint: string };
export type Approval = { hash: string; by: string; name: string; at: string; mode: Mode };
export type Work = {
  id: string; batchId: string; sourceRow: number; sourceSheet: string; sourceHash: string;
  sourceFormat?: typeof CIRI_FIX;
  raw: RawWork; sourceRaw?: RawWork; supplement: Supplement; supplementSources?:Partial<Record<keyof Supplement,SupplementSource>>; assets: Asset[]; assetsConfirmed: boolean;
  volumeSources?: VolumeSources;
  noInstalledAssets?: boolean;
  reviews: Record<string, Review>; revision: number; submitted: boolean; approval: Approval | null;
  numbering?: Partial<Record<Kind,{number:string;sequence:number}>>;
  templateSelection?:Partial<Record<Kind,string>>;
};
export type Issue = { code: string; severity: 'error' | 'review' | 'info'; field: string; message: string; fingerprint: string; resolved: boolean; decision?: Review };
export type WorkView = Work & { issues: Issue[]; status: 'error' | 'review' | 'ready' | 'submitted' | 'approved'; profile?: Profile;requiredSupplementFields?:(keyof Supplement)[] };
export const emptySupplement = (): Supplement => ({ datePT: '', dateSTOP: '', numberPT: '', numberSTOP: '', spkFull: '', supervisorTitle: 'Supervisor Distribusi', makerName: '', makerTitle: 'TL Teknik', party1Name: '', party1Title: '', party2Name: '', party2Title: '', attachmentReference: '', correctionReason: '' });
export const emptyAssets = (raw: RawWork): Asset[] => ASSET_TYPES.map(type => ({ type, state: 'unknown', quantity: type === 'SUTR' ? numberValue(raw.jtr) : null, unit: ['SUTM', 'SUTR', 'SKTM', 'SLTM INDOOR'].includes(type) ? 'KMS' : type.startsWith('Gardu') || type === 'BOX APP 3 FASA' ? 'SET' : 'BUAH', detail: '' }));
export function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || value === '-') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  // Reject ambiguous grouped strings: grouping is not silently stripped.
  if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
export function text(value: unknown): string { return value === null || value === undefined ? '' : String(value).trim(); }
export function workLabel(work:Pick<Work,'raw'>):string {return text(work.raw.customer)||text(work.raw.description)||`WO ${text(work.raw.wo)}`;}
export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function kinds(mode: Mode): Kind[] { return mode === 'paket' ? ['pt', 'stop'] : [mode]; }
export function allowed(user: User, role: Role): boolean { return user.roles.includes(role); }
export function canAccess(user: User, ulp: unknown): boolean { return user.units.includes('*') || user.units.includes(text(ulp)); }
export function issueFingerprint(code: string, field: string, message: string): string { return JSON.stringify([code, field, message]); }
export const REVIEW_REASON_MIN_LENGTH=15;
export const REVIEW_REASON_MAX_LENGTH=1200;
export function validate(work: Work, context: { profile?: Profile; templates: Template[]; duplicate: boolean; mode?: Mode }): Issue[] {
  const issues: Issue[] = [];
  const mode = context.mode ?? 'paket';
  const selectedKinds=kinds(mode);
  const usesCiri=(kind:Kind)=>usesCiriSource(work,kind,context.templates.find(t=>t.kind===kind));
  const allCiri=selectedKinds.every(usesCiri);
  const add = (code: string, severity: Issue['severity'], field: string, message: string) => {
    const fingerprint = issueFingerprint(code, field, message);
    const decision = work.reviews[code + ':' + field];
    issues.push({ code, severity, field, message, fingerprint, resolved: severity === 'info' || (severity === 'review' && !!decision && decision.fingerprint === fingerprint), decision });
  };
  const required = (field: keyof Supplement, name: string) => {
    if (!text(work.supplement[field]) || text(work.supplement[field]) === '0') add('V-04', 'error', field, `${name} belum diisi.`);
  };
  const usedMerge=new Set(kinds(mode).flatMap(kind=>[...templateFields(context.templates.find(t=>t.kind===kind),kind)]));
  const usedRaw=new Set<SourceField>(['wo','ulp']);
  for(const [merge,field] of [['nama_pelanggan','customer'],['pekerjaan','description'],['pelaksana','vendor']] as const)if(usedMerge.has(merge))usedRaw.add(field);
  if(usedMerge.has('nomor_spk')&&!text(work.supplement.spkFull)&&text(work.raw.spkPartial))usedRaw.add('spkPartial');
  for (const field of usedRaw) if (!text(work.raw[field]) || text(work.raw[field]) === '0') add('V-04', 'error', field, `${SOURCE_FIELDS.find(f => f[0] === field)?.[1]} wajib diisi untuk template terpilih.`);
  for (const [key,value] of Object.entries(work.raw)) if (/^#(REF!|VALUE!|DIV\/0!|N\/A|NAME\?|NUM!|SPILL!|FORMULA!|ERROR!)/.test(text(value))) add('V-04',usedRaw.has(key as SourceField)?'error':'info',key,`Nilai sumber ${key} mengandung error Excel (${value}).`);
  const usedSupplement=new Set(kinds(mode).flatMap(kind=>documentFields(context.templates.find(t=>t.kind===kind),kind,mode).map(([field])=>field)));
  for (const [key,value] of Object.entries(work.supplement)) if (usedSupplement.has(key as keyof Supplement)&&/^#(REF!|VALUE!|DIV\/0!|N\/A|NAME\?|NUM!|SPILL!|FORMULA!|ERROR!)/.test(text(value))) add('V-04','error',key,`Isian surat ${key} mengandung error Excel (${value}).`);
  const profile = context.profile;
  if (!profile || (!allCiri&&!profile.confirmed)) add('V-12', 'error', 'profile', 'Profil organisasi ULP belum disahkan.');
  if (!allCiri&&!profile?.unitsConfirmed) add('V-10', 'error', 'units', 'Satuan volume sumber dan pemetaan jaringan belum dikonfirmasi.');
  if (context.duplicate) add('V-05', 'review', 'wo', `WO ${work.raw.wo} dipakai pada lebih dari satu record. Pastikan pekerjaan berbeda; jangan gabungkan otomatis.`);
  const energization=text(work.raw.energization);
  if(energization&&energization.toUpperCase()!=='SELESAI DAN NYALA'&&!(allCiri&&ciriCompletedWithCableNote(energization)))add('V-07','review','energization',`Periksa realisasi pekerjaan: ${energization}`);
  const volumeKeys = ['jtr', 'jtm', 'trafo50', 'trafo100', 'trafo160', 'trafo250'] as const;
  if (!confirmedNoInstalledAssets(work,allCiri)&&volumeKeys.every(k => numberValue(work.raw[k]) === 0)) add('V-08', 'review', 'volume', 'Semua volume sumber nol. Lengkapi aktiva realisasi dan alasan pemeriksaan.');
  for (const k of volumeKeys) {
    if(!text(work.raw[k]))continue; // Optional source reference; verified assets remain mandatory.
    const n = numberValue(work.raw[k]);
    if (n === null || n < 0 || (k.startsWith('trafo') && !Number.isInteger(n))) add('V-09','error',k,`Nilai ${k} tidak valid; gunakan angka nonnegatif${k.startsWith('trafo') ? ' bulat' : ''}.`);
  }
  const assetProblems=assetConfirmationProblems(work,allCiri);
  if(!work.assetsConfirmed&&!assetProblems.some(p=>p.field==='assets'))add('V-10','error','assets','Periksa aktiva yang relevan dan konfirmasi kelengkapan daftar realisasi.');
  for(const problem of assetProblems)add(problem.code,'error',problem.field,problem.message);
  const present = work.assets.filter(a => a.state === 'present');
  const jtm = numberValue(work.raw.jtm) ?? 0;
  const sourceTrafo = [50,100,160,250].map(capacity => ({ capacity, quantity: numberValue(work.raw[`trafo${capacity}` as SourceField]) ?? 0 }));
  const verifiedTrafo = present.flatMap(a => a.transformers ?? []);
  if (sourceTrafo.some(t => text(work.raw[`trafo${t.capacity}` as SourceField]) && t.quantity !== verifiedTrafo.filter(v => v.capacity === t.capacity).reduce((sum,v) => sum + v.quantity,0)) || verifiedTrafo.some(t => ![50,100,160,250].includes(t.capacity))) add('V-14','review','transformers','Rincian trafo terverifikasi berbeda dari kolom sumber. Jelaskan koreksi/kapasitas tambahan.');
  if(work.assetsConfirmed&&profile?.unitsConfirmed) {
    const verifiedJTR=present.filter(a=>a.type==='SUTR').reduce((sum,a)=>sum+(a.quantity??0),0);
    const verifiedJTM=present.filter(a=>['SUTM','SKTM','SLTM INDOOR'].includes(a.type)).reduce((sum,a)=>sum+(a.quantity??0),0);
    if((text(work.raw.jtr)&&Math.abs(verifiedJTR-(numberValue(work.raw.jtr)??0))>1e-10)||(text(work.raw.jtm)&&Math.abs(verifiedJTM-jtm)>1e-10))add('V-14','review','networkVolume',`Volume jaringan terverifikasi (SUTR ${formatVolume(verifiedJTR)}, TM ${formatVolume(verifiedJTM)}) berbeda dari sumber (JTR ${formatVolume(numberValue(work.raw.jtr))}, JTM ${formatVolume(numberValue(work.raw.jtm))}). Jelaskan realisasi/koreksinya.`);
  }
  if(!allCiri){
    for (const field of ['startDate', 'endDate'] as const) if (text(work.raw[field])&&!validDate(text(work.raw[field]))) add('V-11','info',field,'Tanggal referensi pekerjaan tidak valid; tidak dipakai sebagai tanggal BA.');
    if (text(work.raw.startDate)&&text(work.raw.endDate)&&text(work.raw.startDate) > text(work.raw.endDate)) add('V-11','info','workDates','Tanggal akhir referensi pekerjaan mendahului tanggal awal.');
  }
  for (const kind of selectedKinds) {
    const template=context.templates.find(t=>t.kind===kind);
    for(const [field,label] of documentFields(template,kind,mode)){
      if(!['spkFull','attachmentReference'].includes(field)&&!(usesCiri(kind)&&isCiriSignerName(field)))required(field,label);
    }
    const unsupported=unrepresentedAssets(work,template,kind);
    if(unsupported.length)add('V-15','error','assetCoverage',`Template ${kind.toUpperCase()} belum menampilkan aktiva ${unsupported.join(', ')}. Pilih template dengan rincian aktiva yang sesuai.`);
    const dateField = kind === 'pt' ? 'datePT' : 'dateSTOP';
    const numberField = kind === 'pt' ? 'numberPT' : 'numberSTOP';
    if (work.supplement[dateField] && !validDate(work.supplement[dateField])) add('V-11','error',dateField,'Tanggal berita acara tidak valid.');
    const date = work.supplement[dateField];
    if (usesCiri(kind)) {
      const source=work.sourceRaw??work.raw,number=ciriNumber(source);
      if(!validDate(text(source.startDate))||date!==text(source.startDate))add('V-17','error',dateField,'Tanggal CIRI FIX harus memakai tanggal dari baris Excel yang sama. Periksa kolom tanggal pada saat impor.');
      if(!number||work.supplement[numberField]!==number||text(source.ulp)!==text(work.raw.ulp))add('V-17','error',numberField,'Nomor CIRI FIX harus mengikuti kolom NO, ULP, dan tanggal dari baris Excel yang sama. Periksa pemetaan saat impor.');
    } else if (profile && date && ((profile.validFrom && date < profile.validFrom) || (profile.validUntil && date > profile.validUntil))) add('V-12','error',dateField,'Profil/penugasan pejabat tidak berlaku pada tanggal berita acara.');
    if (!context.templates.some(t => t.kind === kind && t.active)) add('V-15','error','template:' + kind,`Template ${kind === 'pt' ? 'Pemasukan Tegangan' : 'STOP'} belum disahkan.`);
  }
  if (usedMerge.has('nomor_spk')&&!text(work.supplement.spkFull)) {
      if(text(work.raw.spkPartial))add('V-13','review','spkFull',`Nomor SP/SPK lengkap belum tersedia; sumber hanya ${work.raw.spkPartial}. Konfirmasi nomor parsial jika memang sah.`);
      else required('spkFull','Nomor SP/SPK lengkap');
  }
  if (mode !== 'pt') {
    const used=templateFields(context.templates.find(t=>t.kind==='stop'),'stop');
    if (used.has('referensi_pt')&&mode === 'stop' && !text(work.supplement.attachmentReference)) add('V-16','error','attachmentReference','Template STOP ini memerlukan referensi BA Pemasukan Tegangan.');
  }
  if(profile?.confirmed) for(const [role,name,title,date] of [
    ...(mode!=='stop'&&!usesCiri('pt')?[['maker',work.supplement.makerName,work.supplement.makerTitle,work.supplement.datePT]]:[]),
    ...(mode!=='pt'&&!usesCiri('stop')?[['party1',work.supplement.party1Name,work.supplement.party1Title,work.supplement.dateSTOP],['party2',work.supplement.party2Name,work.supplement.party2Title,work.supplement.dateSTOP]]:[]),
  ]) if(name&&validDate(date)&&!profile.officials?.some(o=>o.role===role&&o.name===name&&o.title===title&&o.validFrom<=date&&o.validUntil>=date)) add('V-12','error',role,`Nama/jabatan ${name} belum sesuai penugasan pejabat yang berlaku pada tanggal BA.`);
  if (mode === 'paket' && work.supplement.datePT > work.supplement.dateSTOP) add('V-11','review','documentDates','Tanggal pemasukan tegangan sesudah tanggal STOP; periksa atau jelaskan pengecualian.');
  return issues;
}
export function workStatus(work: Work, issues: Issue[]): WorkView['status'] {
  if (issues.some(i => i.severity === 'error')) return 'error';
  if (issues.some(i => i.severity === 'review' && !i.resolved)) return 'review';
  if (work.approval) return 'approved';
  return work.submitted ? 'submitted' : 'ready';
}
export function formatVolume(value: number | null): string {
  if (value === null) return '-';
  return new Intl.NumberFormat('id-ID',{ maximumFractionDigits: value !== 0 && Math.abs(value) < 0.00005 ? 10 : 4 }).format(value);
}
export function csvCell(value: unknown): string {
  let t = text(value);
  if (/^[=+@\-\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replaceAll('"','""') + '"';
}
export function romanMonth(date: string): string { return ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][Number(date.slice(5,7))-1] ?? ''; }
export function dateLabel(date: string): string {
  return validDate(date) ? new Intl.DateTimeFormat('id-ID',{ weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta' }).format(new Date(date+'T12:00:00Z')) : 'Tanggal belum diisi';
}
