import type {Template,User,Kind} from '../shared/domain.ts';
import {db,templates,templateOptions,saveTemplate,nextTemplateVersion,now,audit} from './store.ts';
import {suggestionsForTemplate} from './template-profile-source.ts';
import {isCiriTemplate} from '../shared/ciri-fix.ts';
import {PROFILE_FIELDS} from '../shared/templates.ts';
export function setTemplateAvailability(previous:Template,active:boolean,user:User,deleted=false){
 const version=nextTemplateVersion(previous.kind),next:Template={...previous,active,version,...(deleted?{deleted:true,deletedAt:now()}:{})};
 saveTemplate(next,active&&!isCiriTemplate(next));
 if(!active&&templates().find(t=>t.kind===previous.kind)?.id===previous.id){
  const fallback=templateOptions().filter(t=>t.kind===previous.kind&&t.id!==previous.id&&t.active&&!t.deleted&&!isCiriTemplate(t)).sort((a,b)=>b.version-a.version)[0];
  if(fallback)saveTemplate({...fallback,version},true);
 }
 audit(user.id,deleted?'template.deleted':active?'template.enabled':'template.disabled',previous.id!,{kind:previous.kind,beforeVersion:previous.version,version,documentsPreserved:true,numbersPreserved:true});return next;
}
export function publicTemplate(template:Template,user:User):Template {
 const suggestions=(template.active&&!template.deleted?suggestionsForTemplate(template):template.profileSuggestions)
  ?.filter(s=>!s.ulp||user.units.includes('*')||user.units.includes(s.ulp))
  .map(({ulp,fields,source,warnings})=>({ulp,source,fields:Object.fromEntries(PROFILE_FIELDS.filter(([key])=>fields[key]).map(([key])=>[key,fields[key]])),warnings:warnings.filter(w=>!/masa berlaku|periode|pejabat/i.test(w))}));
 return {...template,profileSuggestions:suggestions};
}
