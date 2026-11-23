import type {Supplement,SupplementSource,Work} from './domain.ts';
import {emptySupplement} from './domain.ts';

export function initialSupplementSources() {
  return Object.fromEntries(Object.entries(emptySupplement()).map(([field,value])=>[field,{value,kind:value?'default':'unavailable',label:value?'Nilai awal aplikasi':'Tidak tersedia dari sumber'}])) as Record<keyof Supplement,SupplementSource>;
}
export function supplementSource(work:Work,field:keyof Supplement):SupplementSource {
  return work.supplementSources?.[field]??{value:work.supplement[field],kind:'existing',label:'Nilai tersimpan; sumber awal belum tercatat'};
}
export function applySupplement(work:Work,patch:Partial<Supplement>,origin?:Pick<SupplementSource,'kind'|'label'>) {
  work.supplementSources??=Object.fromEntries((Object.keys(work.supplement) as (keyof Supplement)[]).map(field=>[field,supplementSource(work,field)]));
  const changes:{field:keyof Supplement;before:string;after:string}[]=[];
  for(const [key,value] of Object.entries(patch)) {
    const field=key as keyof Supplement,before=work.supplement[field],source=supplementSource(work,field);
    // Capture an authoritative first value. Later corrections keep that baseline.
    if(origin&&before===source.value&&(['unavailable','default'].includes(source.kind)||!source.value))work.supplementSources[field]={...origin,value};
    work.supplement[field]=value;
    if(before!==value)changes.push({field,before,after:value});
  }
  return changes;
}
