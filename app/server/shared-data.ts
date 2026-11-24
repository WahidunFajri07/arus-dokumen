import type {Mode,Profile,Supplement,Work,SupplementSource} from '../shared/domain.ts';
import {emptySupplement,kinds,text,validDate} from '../shared/domain.ts';
import {requiredLetterFields} from '../shared/document-fields.ts';
import {hash,templatesFor} from './store.ts';
import {usesCiriSource} from '../shared/ciri-fix.ts';

export type SharedInput={mode:Mode;supplement:Partial<Supplement>;fillEmptyOnly:boolean;fromProfiles:boolean};
export function sharedDataPlan(actor:string,works:Work[],profiles:Profile[],input:SharedInput) {
  const allowed=new Set(works.flatMap(w=>requiredLetterFields(templatesFor(w),input.mode)));
  for(const [field,value] of Object.entries(input.supplement)) {
    if(!allowed.has(field as keyof Supplement)||field==='numberPT'||field==='numberSTOP')throw new Error('Isian bersama hanya menerima field dokumen terpilih. Nomor BA harus diatur melalui penomoran surat.');
    if(/^date/.test(field)&&value&&!validDate(value))throw new Error('Tanggal BA tidak valid.');
  }
  const changes:{id:string;wo:string;ulp:string;fields:{field:keyof Supplement;before:string;after:string;origin?:Pick<SupplementSource,'kind'|'label'>}[]}[]=[],warnings:string[]=[];
  const defaults=emptySupplement();
  for(const w of works) {
    const next={...w.supplement};
    const needed=new Set(requiredLetterFields(templatesFor(w),input.mode));
    const origins:Partial<Record<keyof Supplement,Pick<SupplementSource,'kind'|'label'>>>={};
    const manual=new Set<keyof Supplement>();
    const vacant=(field:keyof Supplement)=>!manual.has(field)&&(!text(next[field])||(!!defaults[field]&&next[field]===defaults[field]));
    for(const [key,value] of Object.entries(input.supplement)) {
      const field=key as keyof Supplement;
      if(!needed.has(field)||(field==='datePT'&&usesCiriSource(w,'pt'))||(field==='dateSTOP'&&usesCiriSource(w,'stop')))continue;
      if(text(value)&&(!input.fillEmptyOnly||vacant(field))){next[field]=text(value);manual.add(field);}
    }
    if(input.fromProfiles) {
      const p=profiles.find(p=>p.ulp===w.raw.ulp);
      const roles:('maker'|'party1'|'party2')[]=input.mode==='pt'?['maker']:input.mode==='stop'?['party1','party2']:['maker','party1','party2'];
      for(const role of roles) {
        if(usesCiriSource(w,role==='maker'?'pt':'stop'))continue;
        const roleLabel=role==='maker'?'pembuat':role==='party1'?'pihak pertama':'pihak kedua';
        const name=(role==='maker'?'makerName':role==='party1'?'party1Name':'party2Name') as keyof Supplement;
        const title=(role==='maker'?'makerTitle':role==='party1'?'party1Title':'party2Title') as keyof Supplement;
        if(!vacant(name)&&!vacant(title))continue;
        const date=role==='maker'?next.datePT:next.dateSTOP;
        if(!p?.confirmed||!validDate(date)||(p.validFrom&&date<p.validFrom)||(p.validUntil&&date>p.validUntil)) {warnings.push(`WO ${w.raw.wo}: ${roleLabel} belum diisi dari master; periksa profil dan tanggal BA.`);continue;}
        const options=p.officials?.filter(o=>o.role===role&&validDate(o.validFrom)&&validDate(o.validUntil)&&o.validFrom<=date&&o.validUntil>=date)??[];
        if(options.length!==1){warnings.push(`WO ${w.raw.wo}: ditemukan ${options.length} pejabat untuk ${roleLabel} pada ${date}; pilih penandatangan secara manual.`);continue;}
        const official=options[0];
        if((!vacant(name)&&next[name]!==official.name)||(!vacant(title)&&next[title]!==official.title)){warnings.push(`WO ${w.raw.wo}: isian ${roleLabel} berbeda dari master; isian dipertahankan.`);continue;}
        const origin={kind:'profile' as const,label:`Master ULP ${p.ulp} v${p.version}, berlaku ${date}`};
        if(vacant(name)){next[name]=official.name;origins[name]=origin;}
        if(vacant(title)){next[title]=official.title;origins[title]=origin;}
      }
    }
    const fields=(Object.keys(next) as (keyof Supplement)[]).filter(f=>next[f]!==w.supplement[f]).map(field=>({field,before:w.supplement[field],after:next[field],...(origins[field]?{origin:origins[field]}:{})}));
    if(fields.length)changes.push({id:w.id,wo:text(w.raw.wo),ulp:text(w.raw.ulp),fields});
  }
  return {changes,warnings:[...new Set(warnings)],count:changes.length,fieldCount:changes.reduce((sum,c)=>sum+c.fields.length,0),planHash:hash(JSON.stringify({actor,input,works:works.map(w=>[w.id,w.revision]),profiles,changes}))};
}
