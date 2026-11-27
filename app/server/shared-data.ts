import type {Mode,Supplement,Work} from '../shared/domain.ts';
import {emptySupplement,text} from '../shared/domain.ts';
import {requiredLetterFields} from '../shared/document-fields.ts';
import {isLetterDate,letterSupplement} from '../shared/letter-data.ts';
import {hash,templatesFor} from './store.ts';

export type SharedInput={mode:Mode;supplement:Partial<Supplement>;fillEmptyOnly:boolean};
export function sharedDataPlan(actor:string,works:Work[],input:SharedInput) {
  const selections=works.map(work=>({work,fields:requiredLetterFields(templatesFor(work),input.mode)}));
  const allowed=new Set(selections.flatMap(({fields})=>fields));
  for(const field of Object.keys(input.supplement)){
    if(isLetterDate(field))throw new Error('Tanggal BA mengikuti kolom tanggal pada file Excel.');
    if(!allowed.has(field as keyof Supplement)||field==='numberPT'||field==='numberSTOP')throw new Error('Isian bersama hanya menerima field dokumen terpilih. Nomor BA harus diatur melalui penomoran surat.');
  }
  const defaults=emptySupplement();
  const changes=selections.flatMap(({work,fields})=>{
    const current=letterSupplement(work);
    const updated=fields.flatMap(field=>{
      const before=current[field],after=text(input.supplement[field]);
      if(!after||before===after||(input.fillEmptyOnly&&text(before)&&before!==defaults[field]))return [];
      return [{field,before,after}];
    });
    return updated.length?[{id:work.id,wo:text(work.raw.wo),ulp:text(work.raw.ulp),fields:updated}]:[];
  });
  return {changes,count:changes.length,fieldCount:changes.reduce((sum,c)=>sum+c.fields.length,0),planHash:hash(JSON.stringify({actor,input,works:works.map(w=>[w.id,w.revision]),changes}))};
}
