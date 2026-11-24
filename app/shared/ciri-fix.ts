import type {Kind, Mode, Supplement, Template, Work} from './domain.ts';
import type {ImportField,ImportMapping} from './import-mapping.ts';
import {kinds, romanMonth, text, validDate} from './domain.ts';

export const CIRI_FIX = 'CIRI FIX';
export const CIRI_FORM = 'contoh FORM BA STOP .cirebon-fix.xls';
export const CIRI_TEMPLATE_IDS = {pt:'ciri-fix-pt',stop:'ciri-fix-stop'} as const;
export const CIRI_ORGANIZATION = {
  company:'PT. PLN (Persero)', division:'Distribusi Jawa Barat', up3:'UP3 Cirebon', city:'Cirebon',
};
export const CIRI_ORGANIZATION_KEY = 'PLN-CIREBON';
export const CIRI_UNUSED_IMPORT_FIELDS = new Set<ImportField>(['endDate','datePT','dateSTOP','numberPT','numberSTOP','spkFull']);

const signerFields = [
  ['makerName','makerTitle'], ['party1Name','party1Title'], ['party2Name','party2Title'],
] as const;

export function isCiriSignerName(field:keyof Supplement) {
  return signerFields.some(([name])=>name===field);
}

export function ciriSignerTitles(ulp:unknown) {
  return {makerTitle:'TL Teknik',party1Title:`Manajer ULP ${text(ulp)}`,party2Title:'Asman Jaringan UP3 Cirebon'};
}

export function clearCiriTitlesFromNames(work:Work) {
  if(work.sourceFormat!==CIRI_FIX)return false;
  const titles=ciriSignerTitles(work.raw.ulp);
  const normalize=(value:unknown)=>text(value).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
  let changed=false;
  for(const [name,title] of signerFields){
    const labels=[titles[title],work.supplement[title],...(title==='party1Title'?['Manajer ULP']:[])].map(normalize).filter(Boolean);
    if(labels.includes(normalize(work.supplement[name]))){work.supplement[name]='';changed=true;}
    const source=work.supplementSources?.[name];
    if(source&&labels.includes(normalize(source.value))){
      work.supplementSources![name]={value:'',kind:'unavailable',label:'Kolom Excel berisi jabatan'};
      changed=true;
    }
  }
  return changed;
}

export function ciriImportMapping(mapping:ImportMapping):ImportMapping {
  return Object.fromEntries(Object.entries(mapping).filter(([field])=>!CIRI_UNUSED_IMPORT_FIELDS.has(field as ImportField)));
}

export function isCiriTemplate(template?: Pick<Template,'id'|'kind'>) {
  return !!template && template.id===CIRI_TEMPLATE_IDS[template.kind];
}

const unitCodes: Record<string,string> = {
  'CIREBON KOTA':'CIKO', 'CILEDUG':'CLD', 'CILIMUS':'CLM', 'KUNINGAN':'KNG', 'SUMBER':'SBR',
};

export function ciriNumber(raw: Work['raw']) {
  const sequence=text(raw.sequence), date=text(raw.startDate), code=unitCodes[text(raw.ulp).toUpperCase()];
  if(!code||!/^\d{1,8}$/.test(sequence)||Number(sequence)<1||!validDate(date))return '';
  return `${sequence.padStart(3,'0')}.BA.STOP/ULP-${code}/${romanMonth(date)}/${date.slice(0,4)}`;
}

export function usesCiriSource(work: Pick<Work,'sourceFormat'|'templateSelection'>, kind: Kind, template:Pick<Template,'id'|'kind'> = {kind,id:work.templateSelection?.[kind]}) {
  return work.sourceFormat===CIRI_FIX&&template?.kind===kind&&isCiriTemplate(template);
}

export function allowsNoInstalledAssets(work: Pick<Work,'sourceFormat'|'templateSelection'>,mode:Mode) {
  return kinds(mode).every(kind=>usesCiriSource(work,kind));
}

export function ciriCompletedWithCableNote(status:string) {
  return /^SELESAI\s+DAN\s+NYALA\s*\(\s*KABEL\s+JUR(?:USAN)?\s+PAKAI\s+TIC\s*\)$/i.test(status);
}

export function ciriDateAndNumber(work: Pick<Work,'raw'|'sourceRaw'>,kind:Kind) {
  const source=work.sourceRaw??work.raw;
  const values={date:text(source.startDate),number:ciriNumber(source)};
  return kind==='pt'?{datePT:values.date,numberPT:values.number}:{dateSTOP:values.date,numberSTOP:values.number};
}
