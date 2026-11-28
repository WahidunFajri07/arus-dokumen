import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Profile, Template, User, Work } from '../shared/domain.ts';
import { canAccess, UNITS } from '../shared/domain.ts';
import {ORIGINAL_LAYOUTS} from '../shared/original-layouts.ts';
import {CIRI_LAYOUTS} from '../shared/ciri-layouts.ts';
import {CIRI_FIX,CIRI_TEMPLATE_IDS,clearCiriTitlesFromNames} from '../shared/ciri-fix.ts';
import {letterSupplement} from '../shared/letter-data.ts';
import {restoreCirebonPtSignerBlock} from '../shared/template-autofill.ts';

export const dataDir = path.resolve(process.env.ARUS_DATA_DIR || 'data');
mkdirSync(dataDir, { recursive: true });
mkdirSync(path.join(dataDir,'uploads'), { recursive: true });
mkdirSync(path.join(dataDir,'artifacts'), { recursive: true });
export const db = new DatabaseSync(path.join(dataDir, 'arus.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,roles TEXT NOT NULL,units TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,hash TEXT NOT NULL,path TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY,name TEXT NOT NULL,sheet TEXT NOT NULL,hash TEXT NOT NULL,owner TEXT NOT NULL,created TEXT NOT NULL,mapping TEXT NOT NULL,excluded INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS import_profiles(owner TEXT NOT NULL REFERENCES users(id),signature TEXT NOT NULL,name TEXT NOT NULL,mapping TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(owner,signature));
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES batches(id),ulp TEXT NOT NULL,data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS record_batch ON records(batch_id);
CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS templates(kind TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS template_library(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS template_drafts(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,base_version INTEGER NOT NULL,data TEXT NOT NULL,proof_hash TEXT,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,owner TEXT NOT NULL,key TEXT UNIQUE NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS job_history_hidden(user_id TEXT NOT NULL REFERENCES users(id),job_id TEXT NOT NULL REFERENCES jobs(id),hidden_at TEXT NOT NULL,PRIMARY KEY(user_id,job_id));
CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY,organization TEXT NOT NULL,kind TEXT NOT NULL,number TEXT NOT NULL,record_id TEXT NOT NULL,revision INTEGER NOT NULL,job_id TEXT NOT NULL,UNIQUE(organization,kind,number));
CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id),record_id TEXT NOT NULL,kind TEXT NOT NULL,path TEXT NOT NULL,name TEXT NOT NULL,hash TEXT NOT NULL,format TEXT NOT NULL DEFAULT 'pdf');
CREATE TABLE IF NOT EXISTS artifact_cleanup(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL);
`);
export const now = () => new Date().toISOString();
export const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');
export const id = () => randomUUID();
export function audit(actor: string, action: string, target: string, detail: unknown = {}) { db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(id(),actor,action,target,JSON.stringify(detail),now()); }
export function publicUser(row: any): User { return {id:row.id,email:row.email,name:row.name,roles:JSON.parse(row.roles),units:JSON.parse(row.units)}; }
export function records(user?: User): Work[] {
  return (db.prepare('SELECT data FROM records ORDER BY rowid').all() as any[]).map(r=>JSON.parse(r.data) as Work).filter(r=>!user || canAccess(user,r.raw.ulp));
}
export function getWork(recordId: string): Work | undefined { const row=db.prepare('SELECT data FROM records WHERE id=?').get(recordId) as any; return row ? JSON.parse(row.data) : undefined; }
export function saveWork(work: Work) {
  clearCiriTitlesFromNames(work);
  db.prepare('INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET ulp=excluded.ulp,data=excluded.data').run(work.id,work.batchId,String(work.raw.ulp),JSON.stringify(work));
}
export function profiles(): Profile[] { return (db.prepare('SELECT data FROM profiles').all() as any[]).map(r=>JSON.parse(r.data)); }
export function templates(): Template[] { return (db.prepare('SELECT data FROM templates ORDER BY kind').all() as any[]).map(r=>JSON.parse(r.data)); }
export function templateOptions(defaults=templates()):Template[] {const all=new Map((db.prepare('SELECT data FROM template_library ORDER BY rowid DESC').all() as any[]).map(r=>{const t=JSON.parse(r.data) as Template;return [t.id!,t] as const;}));for(const t of defaults)all.set(t.id||'default-'+t.kind,{...t,id:t.id||'default-'+t.kind});return [...all.values()];}
export function getTemplateById(templateId:string):Template|undefined {return templateOptions().find(t=>t.id===templateId);}
export function templatesFor(work:Work,defaults=templates(),catalogue?:ReadonlyMap<string|undefined,Template>):Template[] {
  return defaults.map(fallback=>{
    const selected=work.templateSelection?.[fallback.kind];
    if(!selected)return fallback;
    const t=catalogue?catalogue.get(selected):getTemplateById(selected);
    return t?.kind===fallback.kind?t:{...fallback,id:selected,active:false,deleted:true};
  });
}
export function saveTemplate(template:Template,asDefault=false) {
  const next={...template,id:template.id||'default-'+template.kind};
  const data=JSON.stringify(next);
  db.prepare('INSERT INTO template_library VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,kind=excluded.kind').run(next.id,next.kind,data);
  if(asDefault||templates().find(t=>t.kind===next.kind)?.id===next.id)db.prepare('UPDATE templates SET data=? WHERE kind=?').run(data,next.kind);
  return next;
}
export function nextTemplateVersion(kind:Template['kind']) {return Math.max(0,...templateOptions().filter(t=>t.kind===kind).map(t=>t.version))+1;}
export function profileFor(work: Work): Profile | undefined { return profiles().find(p=>p.ulp===work.raw.ulp); }
type DocumentMasters={profile?:Profile;templates:Template[]};
export function snapshot(work: Work, mode: string, {profile,templates:selected}:DocumentMasters={profile:profileFor(work),templates:templatesFor(work)}) {
  const supplement=letterSupplement(work);
  return {work:{...work,supplement,approval:null,submitted:false},profile,templates:selected.map(({profileSuggestions,...template})=>template),mode};
}
export function approvalHash(work: Work, mode: string, masters?:DocumentMasters) {
  const {volumeSources,garduImport,...record}=work;
  return hash(JSON.stringify(snapshot(record,mode,masters)));
}
export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result=fn(); db.exec('COMMIT'); return result; } catch(error) { db.exec('ROLLBACK'); throw error; }
}
for (const ulp of UNITS) {
  const p: Profile={id:ulp.toLowerCase().replaceAll(' ','-'),ulp,company:'PT. PLN (PERSERO)',division:'DISTRIBUSI JAWA BARAT',up3:'UP3 CIREBON',office:'',city:'Cirebon',code:'',organizationKey:'PLN-CIREBON',confirmed:false,unitsConfirmed:false,version:1};
  db.prepare('INSERT OR IGNORE INTO profiles VALUES(?,?)').run(p.id,JSON.stringify(p));
}
for (const t of [{kind:'pt',title:'BERITA ACARA PEMASUKKAN TEGANGAN',version:1,active:false},{kind:'stop',title:'BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN',version:1,active:false}]) db.prepare('INSERT OR IGNORE INTO templates VALUES(?,?)').run(t.kind,JSON.stringify(t));
for(const t of templates()){const next={...t,id:t.id||'default-'+t.kind};db.prepare('UPDATE templates SET data=? WHERE kind=?').run(JSON.stringify(next),next.kind);db.prepare('INSERT OR IGNORE INTO template_library VALUES(?,?,?)').run(next.id,next.kind,JSON.stringify(next));}
// New source formats are separate inactive variants. Tombstones and existing choices stay intact.
for(const kind of ['pt','stop'] as const){const layout=ORIGINAL_LAYOUTS[kind],template:Template={id:'asli-bastop-cab-'+kind+'-v1',kind,title:layout.rows[4].cells[0].text,version:1,active:false,layout};db.prepare('INSERT OR IGNORE INTO template_library VALUES(?,?,?)').run(template.id!,kind,JSON.stringify(template));const row=db.prepare('SELECT data FROM template_library WHERE id=?').get(template.id!) as {data:string};const stored=JSON.parse(row.data) as Template;if(stored.version===1&&!stored.active&&!stored.deleted&&!stored.approvedAt&&stored.layout?.sourceHash===layout.sourceHash)db.prepare('UPDATE template_library SET data=? WHERE id=?').run(JSON.stringify(template),template.id!);}
transaction(()=>{
  if(!db.prepare('PRAGMA table_info(artifacts)').all().some(column=>column.name==='format')){
    db.exec("ALTER TABLE artifacts ADD COLUMN format TEXT NOT NULL DEFAULT 'pdf'");
  }
  for(const kind of ['pt','stop'] as const){
    const id=CIRI_TEMPLATE_IDS[kind],layout=CIRI_LAYOUTS[kind],stored=getTemplateById(id);
    if(!stored)saveTemplate({id,kind,title:CIRI_FIX,version:1,active:true,layout});
    else if(!stored.deleted&&!stored.approvedAt&&stored.layout?.format==='builtin'&&stored.layout.sourceName===layout.sourceName&&JSON.stringify(stored.layout)!==JSON.stringify(layout)){
      saveTemplate({...stored,version:nextTemplateVersion(kind),layout});
    }
  }
  for(const template of templateOptions()){
    if(template.kind!=='pt'||template.deleted||!template.layout)continue;
    const layout=restoreCirebonPtSignerBlock(template.layout);
    if(layout)saveTemplate({...template,layout,version:nextTemplateVersion('pt')});
  }
  const ciriRecords=db.prepare("SELECT data FROM records WHERE json_extract(data,'$.sourceFormat')=?").all(CIRI_FIX) as {data:string}[];
  for(const {data} of ciriRecords){
    const work=JSON.parse(data) as Work;
    if(!clearCiriTitlesFromNames(work))continue;
    work.revision++;work.submitted=false;work.approval=null;work.reviews={};
    saveWork(work);
  }
});
db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run('retention',JSON.stringify({files:90,audit:365}));
db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run('numbering',JSON.stringify({pt:'{seq}.BA.PT/ULP-{code}/{month}/{year}',stop:'{seq}.BA.STOP/ULP-{code}/{month}/{year}',width:3,confirmed:false}));
