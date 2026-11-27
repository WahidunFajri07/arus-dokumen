import * as XLSX from 'xlsx';
import {readBook} from './importer.ts';
import {inspectMaster} from './template-files.ts';
import {PROFILE_FIELDS} from '../shared/templates.ts';
import {UNITS} from '../shared/domain.ts';
export type ProfileCandidate={ulp:string;fields:Record<string,string>;source:string;warnings:string[]};
const norm=(v:unknown)=>String(v??'').trim().toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases:Record<string,string>={badanusaha:'company',kantor:'office',distribusi:'division',kotapenandatanganan:'city',perusahaan:'company',distribusiunitinduk:'division',unitinduk:'division',kantortempatba:'office',namakantor:'office',kota:'city',kodeulp:'code',identitaspenerbit:'organizationKey'};
const key=(v:unknown)=>aliases[norm(v)]||[...PROFILE_FIELDS.map(f=>f[0]),'ulp'].find(k=>norm(k)===norm(v))||norm(v);
export function profileCandidates(bytes:Buffer,name:string):ProfileCandidate[] {
 let lines:string[]=[];const result:ProfileCandidate[]=[];
 if(!/\.docx$/i.test(name)){
  const b=readBook(bytes);
  const visible=(name:string)=>!b.Workbook?.Sheets?.[b.SheetNames.indexOf(name)]?.Hidden;
  const ps=b.SheetNames.find(n=>n.trim().toUpperCase()==='PROFIL'&&visible(n));
  if(ps){const rows=XLSX.utils.sheet_to_json<any[]>(b.Sheets[ps],{header:1,defval:'',raw:true});const header=rows.shift()?.map(key)||[];if(!header.includes('ulp'))throw new Error('Sheet PROFIL memerlukan kolom ULP.');
   for(const row of rows.filter(r=>r.some(v=>String(v).trim())).slice(0,100)){const fields:Record<string,string>={};let ulp='';for(const [index,k] of header.entries()){const v=String(row[index]??'').trim();if(k==='ulp')ulp=v.toUpperCase();else if(PROFILE_FIELDS.some(f=>f[0]===k)&&v&&!/\{\{|^#/.test(v))fields[k]=v;}result.push({ulp,fields,source:ps,warnings:[]});}
   const duplicates=result.filter(c=>result.filter(r=>r.ulp===c.ulp).length>1);if(duplicates.length)throw new Error('ULP berulang pada sheet PROFIL. Sisakan satu profil untuk setiap ULP.');
   return result;
  }
  for(const n of b.SheetNames.filter(n=>visible(n)&&n.trim().toUpperCase()!=='PEJABAT')){const s=b.Sheets[n];for(const [a,c] of Object.entries(s))if(!a.startsWith('!')&&typeof c.v==='string'&&c.v.trim()&&!c.v.includes('{{'))lines.push(c.v.trim());}
 }else{const inspected=inspectMaster(bytes,name,true);lines=inspected.layout?.rows.flatMap(r=>[...r.cells.map(c=>c.text),r.cells.map(c=>c.text).join(' : ')]).filter(t=>!t.includes('{{'))||[];}
 return profileSuggestionsFromLines(lines);
}
export function profileSuggestionsFromLines(lines:string[]):ProfileCandidate[] {
 const labelled:Record<string,string[]>={};let labelledUlp='';for(const line of lines){const m=line.match(/^([^:]{2,80}):\s*(.+)$/);if(!m||m[2].includes('{{'))continue;const k=key(m[1]);if(k==='ulp')labelledUlp=m[2].trim().toUpperCase();if(PROFILE_FIELDS.some(f=>f[0]===k))(labelled[k]??=[]).push(m[2].trim());}
 const fields:Record<string,string>={},warnings=['Periksa usulan identitas dan kode ULP yang terbaca dari teks surat.'];
 const pick=(k:string,values:string[])=>{const unique=[...new Set([...values,...(labelled[k]||[])].map(v=>v.trim()))];if(unique.length===1)fields[k]=unique[0];else if(unique.length>1)warnings.push(`Ada beberapa nilai ${k}; pilih atau isi nilai yang benar di formulir profil.`);};
 pick('company',lines.filter(l=>/^PT\.?\s*PLN\s*\(/i.test(l)&&l.length<80));
 pick('division',lines.filter(l=>/^(?:UNIT BISNIS\s+)?DISTRIBUSI\b/i.test(l)&&l.length<120));
 pick('up3',lines.flatMap(l=>[...l.matchAll(/\bUP3\s+([A-Z][A-Za-z ]+?)(?=\s*-|[,.]|$)/g)].map(m=>'UP3 '+m[1].trim())));
 pick('office',lines.filter(l=>/^(?:di\s+)?Kantor\b/i.test(l)&&!/^Kantor\s*:/i.test(l)).map(l=>l.replace(/^di\s+/i,'').replace(/[.]$/,'')));
 for(const [k] of PROFILE_FIELDS)if(!['company','division','up3','office'].includes(k))pick(k,[]);
 const ulps=UNITS.filter(u=>u===labelledUlp||lines.some(l=>l.toUpperCase().includes('ULP '+u)));return [{ulp:ulps.length===1?ulps[0]:'',fields,source:'Teks surat',warnings}];
}
