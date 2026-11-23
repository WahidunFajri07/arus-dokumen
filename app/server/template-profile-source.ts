import {readFileSync,statSync} from 'node:fs';
import type {Template,TemplateProfileSuggestion} from '../shared/domain.ts';
import {db,hash} from './store.ts';
import {profileCandidates,profileSuggestionsFromLines} from './profile-files.ts';
const cache=new Map<string,{mtime:number;size:number;profiles:TemplateProfileSuggestion[]}>();
export function suggestionsForTemplate(template:Template):TemplateProfileSuggestion[]{
 if(template.profileSuggestions?.length)return template.profileSuggestions;
 if(!template.layout)return [];
 const source=db.prepare('SELECT * FROM uploads WHERE hash=? ORDER BY created DESC LIMIT 1').get(template.layout.sourceHash) as any;
 if(source)try{const stat=statSync(source.path),cached=cache.get(source.hash);if(cached&&cached.mtime===stat.mtimeMs&&cached.size===stat.size)return cached.profiles;const bytes=readFileSync(source.path);if(hash(bytes)!==source.hash)throw new Error('File sumber berubah.');const profiles=profileCandidates(bytes,source.name);if(cache.size>=100)cache.clear();cache.set(source.hash,{mtime:stat.mtimeMs,size:stat.size,profiles});return profiles;}catch{return [{ulp:'',fields:{},officials:[],source:'File sumber',warnings:['File sumber template tidak tersedia atau berubah. Unggah kembali untuk membaca profil.']}];}
 return profileSuggestionsFromLines(template.layout.rows.flatMap(row=>[...row.cells.map(c=>c.text),row.cells.map(c=>c.text).join(' : ')]).filter(s=>!s.includes('{{')));
}
