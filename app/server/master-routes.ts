import type {Express,Request,Response,NextFunction} from 'express';
import multer from 'multer';
import {z} from 'zod';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {db,dataDir,id,hash,now,audit,templates,transaction,profiles,templateOptions,getTemplateById,saveTemplate,nextTemplateVersion} from './store.ts';
import {allowed,canAccess,type Template} from '../shared/domain.ts';
import {templateProblems} from '../shared/templates.ts';
import {autoMapCirebonTemplate} from '../shared/template-autofill.ts';
import {inspectMaster,excelLayout} from './template-files.ts';
import {profileCandidates} from './profile-files.ts';
import {renderPDF} from './pdf.ts';
import {sampleSnapshot,sampleExcel,sampleWord,sampleProfiles} from './master-samples.ts';
import {editableTemplate} from './template-editor.ts';
import {setTemplateAvailability,publicTemplate} from './template-catalogue.ts';
import {CIRI_FIX,isCiriTemplate} from '../shared/ciri-fix.ts';
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
const wrap=(fn:(req:Request,res:Response)=>any)=>(req:Request,res:Response,next:NextFunction)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const admin=(req:Request,_res:Response,next:NextFunction)=>allowed(req.user,'admin')?next():next(fail(403,'Hanya Admin yang dapat mengelola master.'));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:1}});
const cell=z.object({id:z.string().max(30),text:z.string().max(5000),x:z.number().min(0).max(1),width:z.number().positive().max(1),bold:z.boolean().optional(),italic:z.boolean().optional(),underline:z.boolean().optional(),align:z.enum(['left','center','right']).optional(),size:z.number().min(8).max(18).optional()}).strict().refine(c=>c.x+c.width<=1.001,'Posisi isian keluar halaman.');
const layout=z.object({format:z.enum(['excel','docx','builtin']),sourceName:z.string().max(180),sourceHash:z.string().length(64),sheet:z.string().max(100).optional(),range:z.string().max(30).optional(),titleCellId:z.string().min(1).max(30).optional(),rows:z.array(z.object({height:z.number().min(0).max(100),cells:z.array(cell).max(26)}).strict()).min(1).max(700),warnings:z.array(z.string().max(500)).max(20),fontFamily:z.enum(['sans','serif']).optional()}).strict();
const draftInput=z.object({kind:z.enum(['pt','stop']),title:z.string().trim().max(180).refine(title=>title===CIRI_FIX||title.length>=10,'Isi judul minimal 10 karakter.'),layout,baseVersion:z.number().int().optional(),templateId:z.string().min(1).max(100).optional(),expectedTemplateVersion:z.number().int().optional()}).strict();
type StoredDraft=Template&{updatedAt?:string};
export function installMasterRoutes(app:Express,invalidate:(ulp?:string)=>void){
 const getUpload=(req:Request,uploadId:string)=>{const file=db.prepare('SELECT * FROM uploads WHERE id=? AND user_id=?').get(uploadId,req.user.id) as any;if(!file)throw fail(404,'Unggahan master tidak ditemukan.');const bytes=readFileSync(file.path);if(hash(bytes)!==file.hash)throw fail(409,'File unggahan berubah. Unggah kembali.');return {file,bytes};};
 app.get('/api/template-drafts',admin,wrap((req,res)=>{
  const catalogue=new Map(templateOptions().map(t=>[t.id,t]));
  const rows=db.prepare("SELECT id,kind,data,created FROM template_drafts WHERE owner=? ORDER BY COALESCE(json_extract(data,'$.updatedAt'),created) DESC,rowid DESC LIMIT 100").all(req.user.id) as {id:string;kind:Template['kind'];data:string;created:string}[];
  res.json(rows.map(d=>{
   const t=JSON.parse(d.data) as StoredDraft;
   return {id:d.id,templateId:t.id,publishedTemplateId:catalogue.get(t.id)?.id,basedOnVersion:t.basedOnVersion,kind:d.kind,title:t.title,sourceName:t.layout!.sourceName,format:t.layout!.format,hash:hash(d.data),created:d.created,updatedAt:t.updatedAt??d.created};
  }));
 }));
 app.get('/api/template-drafts/:id',admin,wrap((req,res)=>{const d=db.prepare('SELECT data,base_version FROM template_drafts WHERE id=? AND owner=?').get(String(req.params.id),req.user.id) as any;if(!d)throw fail(404,'Draf tidak ditemukan.');res.json({template:publicTemplate(JSON.parse(d.data),req.user),hash:hash(d.data),baseVersion:d.base_version});}));
 app.get('/api/templates/:kind',wrap((req,res)=>{const kind=z.enum(['pt','stop']).parse(req.params.kind),t=templates().find(t=>t.kind===kind);if(!t||t.deleted)throw fail(404,'Template tidak ditemukan.');res.json(publicTemplate(t,req.user));}));
 app.get('/api/templates/:kind/editor',admin,wrap((req,res)=>{const kind=z.enum(['pt','stop']).parse(req.params.kind),t=templates().find(t=>t.kind===kind);if(!t||t.deleted)throw fail(404,'Template tidak ditemukan.');res.json(editableTemplate(publicTemplate(t,req.user)));}));
 app.get('/api/templates/:kind/preview',wrap(async(req,res)=>{const kind=z.enum(['pt','stop']).parse(req.params.kind),t=templates().find(t=>t.kind===kind);if(!t||t.deleted)throw fail(404,'Template tidak ditemukan.');res.type('application/pdf').send(await renderPDF(sampleSnapshot(t),kind,false));}));
 app.delete('/api/templates/:kind',admin,wrap((req,res)=>{
  if(!allowed(req.user,'reviewer'))throw fail(403,'Penghapusan template memerlukan Admin dengan peran Pemeriksa.');
  const kind=z.enum(['pt','stop']).parse(req.params.kind),input=z.object({expectedVersion:z.number().int(),confirmed:z.literal(true)}).strict().parse(req.body);
  const result=transaction(()=>{const previous=templates().find(t=>t.kind===kind);if(!previous||previous.deleted)throw fail(404,'Template sudah dihapus.');if(previous.version!==input.expectedVersion)throw fail(409,'Template berubah. Periksa ulang sebelum menghapus.');invalidate();const next=setTemplateAvailability(previous,false,req.user,true);return {ok:true,kind,version:next.version};});res.json(result);
 }));
 app.delete('/api/template-drafts/:id',admin,wrap((req,res)=>{
  const input=z.object({expectedHash:z.string().length(64),confirmed:z.literal(true)}).strict().parse(req.body);
  const result=transaction(()=>{const d=db.prepare('SELECT * FROM template_drafts WHERE id=? AND owner=?').get(String(req.params.id),req.user.id) as any;if(!d)throw fail(404,'Draf tidak ditemukan.');if(input.expectedHash!==hash(d.data))throw fail(409,'Draf berubah. Periksa ulang sebelum menghapus.');db.prepare('DELETE FROM template_drafts WHERE id=? AND owner=?').run(d.id,req.user.id);audit(req.user.id,'template.draft_deleted',d.id,{kind:d.kind,title:JSON.parse(d.data).title,hash:input.expectedHash});return {ok:true,id:d.id};});res.json(result);
 }));
 app.get('/api/master-files/example',admin,wrap(async(req,res)=>{const format=z.enum(['excel','docx','profiles']).parse(req.query.format),kind=z.enum(['pt','stop']).parse(req.query.kind??'pt');const bytes=format==='profiles'?sampleProfiles():format==='docx'?await sampleWord(kind):sampleExcel(kind);const name=format==='profiles'?'CONTOH_MASTER_PROFIL_DUMMY.xlsx':`CONTOH_TEMPLATE_${kind.toUpperCase()}.${format==='docx'?'docx':'xlsx'}`;res.type(format==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(name).send(bytes);}));
 app.post('/api/master-files/inspect',admin,upload.single('file'),wrap((req,res)=>{
  if(!req.file)throw fail(400,'Pilih file master.');const name=Buffer.from(req.file.originalname,'latin1').toString('utf8').replace(/[^a-zA-Z0-9_. ()-]/g,'_').slice(0,160),bytes=req.file.buffer;
  const purpose=z.enum(['template','profiles']).default('template').parse(req.body.purpose),info=inspectMaster(bytes,name,purpose==='profiles'),uploadId=id(),filePath=path.join(dataDir,'uploads',uploadId+path.extname(name).toLowerCase());
  const candidates=profileCandidates(bytes,name).filter(c=>!c.ulp||canAccess(req.user,c.ulp));
  writeFileSync(filePath,bytes);db.prepare('INSERT INTO uploads VALUES(?,?,?,?,?,?)').run(uploadId,req.user.id,name,hash(bytes),filePath,now());audit(req.user.id,'master.inspected',uploadId,{name,format:info.format});
  res.json({uploadId,name,...info,profiles:candidates,profileTargets:profiles().filter(p=>canAccess(req.user,p.ulp)).map(p=>({id:p.id,ulp:p.ulp}))});
 }));
 app.post('/api/master-files/layout',admin,wrap((req,res)=>{
  const input=z.object({uploadId:z.string().uuid(),sheet:z.string().max(100),range:z.string().max(30),kind:z.enum(['pt','stop']).optional()}).strict().parse(req.body);
  const {file,bytes}=getUpload(req,input.uploadId),layout=excelLayout(bytes,file.name,input.sheet,input.range);
  res.json(autoMapCirebonTemplate(layout,input.kind)??layout);
 }));
 const saveDraft=(req:Request,update=false)=>transaction(()=>{
  const schema=update?draftInput.extend({expectedHash:z.string().length(64)}):draftInput,input=schema.parse(req.body);
  if(input.layout.rows.reduce((n,r)=>n+r.cells.length,0)>1000)throw fail(400,'Maksimal 1.000 isian template.');
  const previous=templates().find(t=>t.kind===input.kind)!;if(input.baseVersion!==undefined&&input.baseVersion!==previous.version)throw fail(409,'Template utama berubah. Buka kembali editor sebelum menyimpan.');
  let draftId=id(),previousDraft:Template|undefined;if(update){const d=db.prepare('SELECT * FROM template_drafts WHERE id=? AND owner=?').get(String(req.params.id),req.user.id) as any;if(!d)throw fail(404,'Draf tidak ditemukan.');if(hash(d.data)!==(input as any).expectedHash)throw fail(409,'Draf berubah. Buka kembali sebelum menyimpan.');draftId=d.id;previousDraft=JSON.parse(d.data);}
  if(input.templateId&&previousDraft?.id&&input.templateId!==previousDraft.id)throw fail(409,'Draf terkait dengan template lain. Buka draf yang sesuai.');
  const templateId=previousDraft?.id||input.templateId||id(),source=getTemplateById(templateId);
  if(input.templateId&&(!source||source.deleted||source.kind!==input.kind))throw fail(404,'Template yang diedit tidak tersedia.');
  if(input.expectedTemplateVersion!==undefined&&source?.version!==input.expectedTemplateVersion)throw fail(409,'Template yang diedit berubah. Buka kembali editor.');
  let suggestions=source?.profileSuggestions||previousDraft?.profileSuggestions||[];
  const original=db.prepare('SELECT * FROM uploads WHERE user_id=? AND hash=? ORDER BY created DESC LIMIT 1').get(req.user.id,input.layout.sourceHash) as any;
  if(original){const bytes=readFileSync(original.path);if(hash(bytes)!==original.hash)throw fail(409,'File sumber berubah. Unggah kembali.');suggestions=profileCandidates(bytes,original.name).filter(p=>!p.ulp||canAccess(req.user,p.ulp));}
  const data={id:templateId,kind:input.kind,title:input.title,layout:input.layout,profileSuggestions:suggestions,basedOnVersion:previousDraft?previousDraft.basedOnVersion:source?.version,version:nextTemplateVersion(input.kind),active:false,updatedAt:now()},serialized=JSON.stringify(data);
  if(update)db.prepare('UPDATE template_drafts SET kind=?,base_version=?,data=?,proof_hash=NULL WHERE id=? AND owner=?').run(input.kind,previous.version,serialized,draftId,req.user.id);
  else db.prepare('INSERT INTO template_drafts VALUES(?,?,?,?,?,?,?)').run(draftId,req.user.id,input.kind,previous.version,serialized,null,now());
  audit(req.user.id,update?'template.draft_updated':'template.draft_created',draftId,{kind:input.kind,title:input.title});
  return {id:draftId,hash:hash(serialized),problems:templateProblems(input.layout,input.kind),baseVersion:previous.version};
 });
 app.post('/api/template-drafts',admin,wrap((req,res)=>res.json(saveDraft(req))));
 app.put('/api/template-drafts/:id',admin,wrap((req,res)=>res.json(saveDraft(req,true))));
 app.get('/api/template-drafts/:id/preview',admin,wrap(async(req,res)=>{const draft=db.prepare('SELECT * FROM template_drafts WHERE id=? AND owner=?').get(String(req.params.id),req.user.id) as any;if(!draft)throw fail(404,'Draf tidak ditemukan.');const t=JSON.parse(draft.data) as Template,bytes=await renderPDF(sampleSnapshot(t),t.kind,false);db.prepare('UPDATE template_drafts SET proof_hash=? WHERE id=?').run(hash(draft.data),draft.id);res.type('application/pdf').send(bytes);}));
 app.post('/api/templates/:kind/activate',admin,wrap(async(req,res)=>{
  if(!allowed(req.user,'reviewer'))throw fail(403,'Aktivasi memerlukan Admin dengan peran Pemeriksa.');
  const kind=z.enum(['pt','stop']).parse(req.params.kind),input=z.object({draftId:z.string().uuid(),proofHash:z.string().length(64),baseVersion:z.number().int(),confirmed:z.literal(true)}).strict().parse(req.body),draft=db.prepare('SELECT * FROM template_drafts WHERE id=? AND owner=? AND kind=?').get(input.draftId,req.user.id,kind) as any;
  if(!draft)throw fail(404,'Draf tidak ditemukan.');if(draft.proof_hash!==input.proofHash||hash(draft.data)!==input.proofHash)throw fail(409,'Buka pratinjau PDF draf ini sebelum aktivasi.');
  const t=JSON.parse(draft.data) as StoredDraft,problems=templateProblems(t.layout!,kind);if(problems.length)throw fail(400,problems.join(' '));await renderPDF(sampleSnapshot(t),kind,true);
  transaction(()=>{const currentDraft=db.prepare('SELECT data,proof_hash FROM template_drafts WHERE id=? AND owner=?').get(draft.id,req.user.id) as any;if(!currentDraft)throw fail(404,'Draf sudah dihapus.');if(hash(currentDraft.data)!==input.proofHash||currentDraft.proof_hash!==input.proofHash)throw fail(409,'Draf berubah. Buat pratinjau ulang.');const previous=templates().find(t=>t.kind===kind)!;if(previous.version!==input.baseVersion||draft.base_version!==input.baseVersion)throw fail(409,'Template aktif berubah. Buat pratinjau baru dari versi terkini.');const existing=t.id?getTemplateById(t.id):undefined;if(existing&&(existing.deleted||t.basedOnVersion!==existing.version))throw fail(409,'Versi template yang diedit berubah atau dihapus. Buka kembali editor.');const {basedOnVersion,updatedAt,...content}=t;const next={...content,id:t.id||id(),version:nextTemplateVersion(kind),active:true,approvedBy:req.user.id,approvedAt:now()};invalidate();saveTemplate(next,!isCiriTemplate(next));audit(req.user.id,'template.activated',kind,{version:next.version,sourceHash:t.layout?.sourceHash,draftId:draft.id});res.json(publicTemplate(next,req.user));});
 }));
}
