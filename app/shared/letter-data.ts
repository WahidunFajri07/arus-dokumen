import type {Supplement,SupplementSource,Work} from './domain.ts';
import {text,validDate} from './domain.ts';

export const SIGNER_NAMES = ['makerName','party1Name','party2Name'] as const;
export const isSignerName = (field:string) => SIGNER_NAMES.some(name=>name===field);
export const isLetterDate = (field:string) => field==='datePT'||field==='dateSTOP';

export function letterDate(work:Work) {
  const dates=['datePT','dateSTOP'] as const;
  const imported=dates.flatMap(field=>{
    const source=work.supplementSources?.[field];
    return source?.kind==='excel'&&source.value?[source]:[];
  });
  const original=text((work.sourceRaw??work.raw).startDate);
  const sources=work.letterDateSources??(original
    ? [imported.find(source=>source.value===original)??{value:original,kind:'excel',label:`Excel: ${work.sourceSheet}, baris ${work.sourceRow}`} satisfies SupplementSource]
    : imported);
  const candidates=work.letterDateSources?sources:sources.filter((source,index)=>sources.findIndex(other=>other.value===source.value)===index);
  const source=candidates.length===1?candidates[0]:undefined;
  const value=source&&validDate(source.value)?source.value:'';
  return {value,source,sources,ambiguous:candidates.length>1};
}

function automaticName(source?:SupplementSource) {
  return !!source&&!source.manuallyEntered&&(source.kind==='excel'||source.kind==='profile');
}

export function letterSupplement(work:Work):Supplement {
  const {value}=letterDate(work);
  const next={...work.supplement,datePT:value,dateSTOP:value};
  for(const name of SIGNER_NAMES){
    const source=work.supplementSources?.[name];
    if(automaticName(source)&&next[name]===source?.value)next[name]='';
  }
  return next;
}

export function markManualNames(work:Work,patch:Partial<Supplement>) {
  for(const name of SIGNER_NAMES){
    const source=work.supplementSources?.[name];
    if(source&&automaticName(source)&&text(patch[name])&&patch[name]===source.value)source.manuallyEntered=true;
  }
}
