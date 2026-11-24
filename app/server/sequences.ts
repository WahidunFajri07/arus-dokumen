import type {Work,Kind} from '../shared/domain.ts';
import {romanMonth,validDate} from '../shared/domain.ts';
import {db,profileFor} from './store.ts';
import {CIRI_ORGANIZATION_KEY,usesCiriSource} from '../shared/ciri-fix.ts';
export type NumberPolicy={pt:string;stop:string;width:number;confirmed:boolean};
export function numberOrganization(work:Work,kind:Kind) {return usesCiriSource(work,kind)?CIRI_ORGANIZATION_KEY:profileFor(work)?.organizationKey;}
export function scopeFor(work:Work,kind:Kind) {const date=kind==='pt'?work.supplement.datePT:work.supplement.dateSTOP;return JSON.stringify([numberOrganization(work,kind),String(work.raw.ulp),kind,date.slice(0,4)]);}
export function sequenceOf(number:string):number|null {const match=number.match(/^(\d+)(?=[.\-/])/);return match?Number(match[1]):null;}
export function sequenceFor(work:Work,kind:Kind,number:string) {const saved=work.numbering?.[kind];return saved?.number===number?saved.sequence:sequenceOf(number);}
export function usedSequences() {
 const result=new Map<string,Set<number>>(),unknown=new Set<string>(),jobs=new Map<string,any>();
 for(const row of db.prepare('SELECT data FROM jobs').all() as any[]){const job=JSON.parse(row.data);jobs.set(job.id,job);}
 for(const r of db.prepare('SELECT * FROM reservations').all() as any[]){
  const item=jobs.get(r.job_id)?.items.find((i:any)=>i.snapshot.work.id===r.record_id);if(!item)continue;
  const w=item.snapshot.work,p=item.snapshot.profile,date=r.kind==='pt'?w.supplement.datePT:w.supplement.dateSTOP;
  const seq=sequenceFor(w,r.kind,r.number);if(!validDate(date))continue;
  const key=JSON.stringify([usesCiriSource(w,r.kind)?r.organization:p?.organizationKey??r.organization,String(w.raw.ulp),r.kind,date.slice(0,4)]);
  if(seq===null){unknown.add(key);continue;}
  if(!result.has(key))result.set(key,new Set());result.get(key)!.add(seq);
 }
 return {sequences:result,unknown};
}
export function formatNumber(policy:NumberPolicy,work:Work,kind:Kind,sequence:number) {
 const p=profileFor(work)!;const date=kind==='pt'?work.supplement.datePT:work.supplement.dateSTOP;
 return policy[kind].replaceAll('{seq}',String(sequence).padStart(policy.width,'0')).replaceAll('{code}',p.code).replaceAll('{month}',romanMonth(date)).replaceAll('{year}',date.slice(0,4));
}
export function checkSequenceClaims(works:Work[],kinds:Kind[]) {
 const used=usedSequences().sequences;
 for(const work of works)for(const kind of kinds){const number=kind==='pt'?work.supplement.numberPT:work.supplement.numberSTOP,seq=sequenceFor(work,kind,number);if(seq===null)continue;const scope=scopeFor(work,kind);if(used.get(scope)?.has(seq))throw new Error(`Nomor urut ${seq} untuk ${work.raw.ulp}, ${kind.toUpperCase()}, tahun ${(kind==='pt'?work.supplement.datePT:work.supplement.dateSTOP).slice(0,4)} sudah digunakan. Pilih nomor awal lain.`);if(!used.has(scope))used.set(scope,new Set());used.get(scope)!.add(seq);}
}
