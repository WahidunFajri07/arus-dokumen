import {db,hash,now,audit} from './store.ts';
import {normalizeHeader} from '../shared/import-mapping.ts';
import type {ImportHeader,ImportMapping,ImportField} from '../shared/import-mapping.ts';

function signature(headers:ImportHeader[]) {return hash(JSON.stringify(headers.map(h=>normalizeHeader(h.label)).sort()));}
export function savedImportProfile(owner:string,headers:ImportHeader[]) {
  const row=db.prepare('SELECT name,mapping FROM import_profiles WHERE owner=? AND signature=?').get(owner,signature(headers)) as {name:string;mapping:string}|undefined;
  if(!row)return;
  const saved=JSON.parse(row.mapping) as Record<ImportField,string>,mapping:ImportMapping={};
  for(const [field,label] of Object.entries(saved)) {
    const matches=headers.filter(h=>normalizeHeader(h.label)===label);
    if(matches.length!==1)return; // Duplicate headers cannot be reused safely.
    mapping[field as ImportField]=matches[0].column;
  }
  return {name:row.name,mapping};
}
export function saveImportProfile(owner:string,name:string,headers:ImportHeader[],mapping:ImportMapping) {
  const labels:Record<string,string>={};
  for(const [field,column] of Object.entries(mapping))if(column){
    const label=normalizeHeader(headers.find(h=>h.column===column)!.label);
    if(headers.filter(h=>normalizeHeader(h.label)===label).length!==1)throw new Error('Profil tidak dapat disimpan karena nama header berulang. Gunakan impor tanpa menyimpan profil atau perjelas header.');
    labels[field]=label;
  }
  const key=signature(headers);
  db.prepare('INSERT INTO import_profiles VALUES(?,?,?,?,?) ON CONFLICT(owner,signature) DO UPDATE SET name=excluded.name,mapping=excluded.mapping,updated=excluded.updated').run(owner,key,name,JSON.stringify(labels),now());
  audit(owner,'import.profile.saved',key,{name});
}
