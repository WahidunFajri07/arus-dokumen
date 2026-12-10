import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import helmet from 'helmet';
import { ZipArchive } from 'archiver';
import { readFileSync, writeFileSync, existsSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { User, Work, Mode, Profile, Template, RawWork } from '../shared/domain.ts';
import { allowed, canAccess, validate, workStatus, workLabel, MAX_BATCH_RECORDS, SOURCE_FIELDS, csvCell, validDate,romanMonth,kinds, REVIEW_REASON_MIN_LENGTH, REVIEW_REASON_MAX_LENGTH } from '../shared/domain.ts';
import { db, dataDir, id, now, hash, audit, publicUser, records, getWork, saveWork, profiles, profileFor, templates,templateOptions,templatesFor,saveTemplate,getTemplateById, snapshot, approvalHash, transaction } from './store.ts';
import { inspectBook, inspectSheet, readBook, commitImport } from './importer.ts';
import {savedImportProfile} from './import-profiles.ts';
import {sharedDataPlan} from './shared-data.ts';
import {applySupplement} from '../shared/supplement-source.ts';
import {requiredLetterFields} from '../shared/document-fields.ts';
import { renderPDF, type DocumentSnapshot } from './pdf.ts';
import { canRetryJob, createJob, getJob, jobAllowed, runJob, type Job } from './jobs.ts';
import {jobDownload} from './job-download.ts';
import { previewDeletion, deleteImportedData } from './deletion.ts';
import { completeImport } from './enrich.ts';
import { canDeleteHistory, hiddenHistory, historyPreview, deleteHistory } from './history.ts';
import {installMasterRoutes} from './master-routes.ts';
import {installCatalogueRoutes} from './catalogue-routes.ts';
import {publicTemplate} from './template-catalogue.ts';
import {usedSequences,scopeFor,sequenceFor,formatNumber} from './sequences.ts';
import {allowsNoInstalledAssets,ciriDateAndNumber,usesCiriSource} from '../shared/ciri-fix.ts';
import {isLetterDate,letterDate,letterSupplement,markManualNames} from '../shared/letter-data.ts';
import {assetConfirmationProblems,hasAssetEvidence} from '../shared/asset-scope.ts';
import {workSampleName,workSampleWorkbook} from './work-sample.ts';
import {verifiedGatewayIp} from './proxy-client.ts';

declare global { namespace Express { interface Request { user: User } } }
export const app=express();
app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy:false,crossOriginEmbedderPolicy:false}));
app.use(express.json({limit:'2mb'}));
const wrap=(fn:(req:Request,res:Response)=>any)=>(req:Request,res:Response,next:NextFunction)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
const requireRole=(role:'admin'|'reviewer'|'operator')=>(req:Request,_res:Response,next:NextFunction)=>allowed(req.user,role)?next():next(fail(403,'Akun tidak memiliki kewenangan untuk aksi ini.'));
const safeName=(value:string)=>value.replace(/[^a-zA-Z0-9_. -]/g,'_').slice(0,160);
const sampleFile=()=>process.env.ARUS_SAMPLE_FILE?path.resolve(process.env.ARUS_SAMPLE_FILE):undefined;
function sampleAvailable(file=sampleFile()) {
  if(process.env.ARUS_SAMPLE_ENABLED==='0')return false;
  if(!file)return true;
  try{return statSync(file).isFile();}catch{return false;}
}
const modeSchema=z.enum(['paket','pt','stop']);
function passwordHash(password:string) {const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(password,salt,64).toString('hex');}
function passwordMatches(password:string,stored:string) {const [salt,digest]=stored.split(':');return timingSafeEqual(scryptSync(password,salt,64),Buffer.from(digest,'hex'));}
const sessionCookie='arus_session';
const sessionCookieOptions=()=>({httpOnly:true,sameSite:'strict' as const,secure:process.env.ARUS_HTTPS==='1',path:'/'});
function sessionToken(req:Request) {
  const prefix=sessionCookie+'=';
  return req.headers.cookie?.split(';').map(cookie=>cookie.trim()).find(cookie=>cookie.startsWith(prefix))?.slice(prefix.length);
}
function login(res:Response,user:User) {
  const token=randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token),user.id,Date.now()+8*3600000);
  res.cookie(sessionCookie,token,{...sessionCookieOptions(),maxAge:8*3600000});
  return user;
}
function current(req:Request) {
  const token=sessionToken(req);
  if(!token) return;
  const row=db.prepare('SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>?').get(hash(token),Date.now()) as any;
  return row?publicUser(row):undefined;
}
app.use('/api',(req,res,next)=> {
  res.set('Cache-Control','no-store');
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers['x-requested-with']!=='arus') return next(fail(403,'Permintaan harus berasal dari aplikasi.'));
  if(req.headers.origin) {const origin=new URL(req.headers.origin);if(origin.host!==req.headers.host) return next(fail(403,'Origin permintaan tidak sesuai.'));}
  next();
});
app.get('/api/health',(_req,res)=>res.json({ok:true,service:'arus'}));
app.get('/api/auth/session',(req,res)=>res.json({user:current(req)||null,needsSetup:!(db.prepare('SELECT id FROM users LIMIT 1').get())}));
const credentials=z.object({email:z.string().email().max(150),password:z.string().min(10).max(200),name:z.string().trim().min(2).max(80)});
app.post('/api/auth/setup',wrap((req,res)=> {
  const input=credentials.parse(req.body);
  const user:User={id:id(),name:input.name,email:input.email.toLowerCase(),roles:['admin','reviewer','operator'],units:['*']};
  transaction(()=> {
    if(db.prepare('SELECT id FROM users LIMIT 1').get()) throw fail(409,'Aplikasi sudah dikonfigurasi. Silakan masuk.');
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(user.id,user.email,user.name,passwordHash(input.password),JSON.stringify(user.roles),JSON.stringify(user.units));
    audit(user.id,'account.bootstrap',user.id,{combinedRoles:true});
  });
  res.json({user:login(res,user)});
}));
const loginAttempts=new Map<string,{count:number;until:number}>();
const loginWindowMs=15*60*1000;
let nextLoginSweep=0;
app.post('/api/auth/login',wrap((req,res)=> {
  const input=z.object({email:z.string().email(),password:z.string().max(200)}).parse(req.body);
  const time=Date.now();
  if(time>=nextLoginSweep){
    for(const [ip,attempt] of loginAttempts)if(attempt.until<=time)loginAttempts.delete(ip);
    nextLoginSweep=time+loginWindowMs;
  }
  const key=verifiedGatewayIp(req)||req.ip||'local';
  const previous=loginAttempts.get(key);
  if(previous&&previous.until>time&&previous.count>=10) throw fail(429,'Terlalu banyak percobaan masuk. Coba kembali dalam 15 menit.');
  const row=db.prepare('SELECT * FROM users WHERE email=?').get(input.email.toLowerCase()) as any;
  if(!row||!passwordMatches(input.password,row.password)) {loginAttempts.set(key,{count:previous&&previous.until>time?previous.count+1:1,until:time+loginWindowMs});throw fail(401,'Email atau kata sandi tidak sesuai.');}
  loginAttempts.delete(key);
  audit(row.id,'account.login',row.id);
  res.json({user:login(res,publicUser(row))});
}));
app.post('/api/auth/logout',wrap((req,res)=>{
  const token=sessionToken(req);
  if(token)db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token));
  res.clearCookie(sessionCookie,sessionCookieOptions());
  res.json({ok:true});
}));
app.use('/api',(req,_res,next)=>{const user=current(req);if(!user)return next(fail(401,'Sesi berakhir. Silakan masuk kembali.'));req.user=user;next();});
function accessibleWork(req:Request,recordId:string) {
  const work=getWork(recordId);
  if(!work||!canAccess(req.user,work.raw.ulp)) throw fail(404,'Pekerjaan tidak ditemukan.');
  return work;
}
function profileIdentity(profile:Profile & {validFrom?:unknown;validUntil?:unknown;officials?:unknown}):Profile {
  const {validFrom,validUntil,officials,...identity}=profile;
  return identity;
}
function recordView(work:Work,all:Work[],mode:Mode,context={
  profile:profileFor(work),templates:templatesFor(work),duplicate:all.filter(w=>w.raw.wo===work.raw.wo).length>1
}) {
  const {profile,templates:selected}=context;
  const issues=validate(work,{...context,mode});
  const supplement=letterSupplement(work);
  const date=letterDate(work);
  const dateSource=date.source??{value:'',kind:'unavailable' as const,label:'Periksa pemetaan tanggal di Excel'};
  const supplementSources={...work.supplementSources,datePT:dateSource,dateSTOP:dateSource};
  const effective={...work,supplement,supplementSources,letterDateSources:date.source?[date.source]:date.sources,approval:work.approval?.mode===mode&&work.approval.hash===approvalHash(work,mode,context)?work.approval:null};
  return {...effective,profile:profile&&profileIdentity(profile),requiredSupplementFields:requiredLetterFields(selected,mode),issues,status:workStatus(effective,issues)};
}
function noActiveJob(work:Work) {
  for(const row of db.prepare("SELECT data FROM jobs WHERE status IN ('queued','running')").all() as any[]) {
    if(JSON.parse(row.data).items.some((i:any)=>i.snapshot.work.id===work.id)) throw fail(409,'Pekerjaan sedang dibuat menjadi dokumen. Tunggu job selesai sebelum mengubah data.');
  }
}
app.get('/api/workspace',wrap((req,res)=> {
  const mode=modeSchema.parse(req.query.mode??'paket'), globalWorks=records(), all=globalWorks.filter(w=>canAccess(req.user,w.raw.ulp));
  const profileList=profiles(),defaults=templates(),catalogue=templateOptions(defaults);
  const byTemplateId=new Map(catalogue.map(t=>[t.id,t]));
  const workOrderCounts=new Map<RawWork['wo'],number>();
  for(const {raw:{wo}} of globalWorks)workOrderCounts.set(wo,(workOrderCounts.get(wo)??0)+1);
  const views=all.map(work=>recordView(work,globalWorks,mode,{
    profile:profileList.find(p=>p.ulp===work.raw.ulp),
    templates:templatesFor(work,defaults,byTemplateId),
    duplicate:(workOrderCounts.get(work.raw.wo)??0)>1
  }));
  const jobs=(db.prepare('SELECT data FROM jobs ORDER BY created DESC').all() as {data:string}[]).map(r=>JSON.parse(r.data) as Job).filter(j=>jobAllowed(j,req.user));
  const hidden=hiddenHistory(req.user);
  const visibleJobs=jobs.map(job=>({...job,canDelete:canDeleteHistory(req.user,job),legacyHidden:hidden.has(job.id)}))
    .filter(job=>job.canDelete||!job.legacyHidden);
  const batchIds=new Set(all.map(w=>w.batchId));
  const batches=(db.prepare('SELECT * FROM batches ORDER BY created DESC').all() as any[]).filter(b=>batchIds.has(b.id));
  const publicCatalogue=catalogue.filter(t=>!t.deleted).map(t=>publicTemplate(t,req.user));
  const publicById=new Map(publicCatalogue.map(t=>[t.id,t]));
  res.json({
    sampleAvailable:sampleAvailable(),records:views,
    batches:batches.map(b=>({...b,mapping:JSON.parse(b.mapping)})),
    profiles:profileList.filter(p=>canAccess(req.user,p.ulp)).map(profileIdentity),
    templates:defaults.map(t=>publicById.get(t.id)??publicTemplate(t,req.user)),
    templateOptions:publicCatalogue,
    metrics:{generatedPDFs:visibleJobs.reduce((sum,j)=>sum+j.completed,0)},
    jobs:visibleJobs.map(j=>({...j,items:j.items.map(i=>({status:i.status,error:i.error,work:{id:i.snapshot.work.id,wo:i.snapshot.work.raw.wo,customer:workLabel(i.snapshot.work),ulp:i.snapshot.work.raw.ulp}}))})),
    settings:JSON.parse((db.prepare("SELECT value FROM settings WHERE key='retention'").get() as any).value),
    numbering:JSON.parse((db.prepare("SELECT value FROM settings WHERE key='numbering'").get() as any).value)
  });
}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:1}});
const deleteTargetSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('batch'),batchId:z.string().uuid()}).strict(),
  z.object({type:z.literal('records'),ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS)}).strict(),
  z.object({type:z.literal('all')}).strict(),
]);
const deleteConfirmationSchema=z.object({planHash:z.string().length(64),confirmed:z.literal(true),reason:z.string().trim().min(1).max(500).optional(),confirmation:z.string().trim().max(20).optional()}).strict();
app.post('/api/imports/delete-preview',wrap((req,res)=>res.json(previewDeletion(req.user,deleteTargetSchema.parse(req.body)))));
app.delete('/api/imports',requireRole('admin'),wrap((req,res)=> {
  res.json(deleteImportedData(req.user,{type:'all'},deleteConfirmationSchema.parse(req.body)));
}));
app.delete('/api/imports/:id',wrap((req,res)=> {
  const batchId=z.string().uuid().parse(req.params.id);
  res.json(deleteImportedData(req.user,{type:'batch',batchId},deleteConfirmationSchema.parse(req.body)));
}));
app.delete('/api/records',wrap((req,res)=> {
  const {ids,...confirmation}=deleteConfirmationSchema.extend({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS)}).parse(req.body);
  res.json(deleteImportedData(req.user,{type:'records',ids},confirmation));
}));
app.post('/api/imports/inspect',requireRole('operator'),upload.single('file'),wrap((req,res)=> {
  if(!req.file||!/^.*\.(xlsx|xls)$/i.test(req.file.originalname)) throw fail(400,'Pilih file .xlsx atau .xls.');
  const details=inspectBook(req.file.buffer), uploadId=id(),filePath=path.join(dataDir,'uploads',uploadId+'.bin');
  writeFileSync(filePath,req.file.buffer);
  db.prepare('INSERT INTO uploads VALUES(?,?,?,?,?,?)').run(uploadId,req.user.id,safeName(req.file.originalname),hash(req.file.buffer),filePath,now());
  const sheets=details.sheets.map(s=>({...s,savedProfile:savedImportProfile(req.user.id,s.headers)}));
  res.json({id:uploadId,name:safeName(req.file.originalname),...details,sheets,repeated:!!db.prepare('SELECT id FROM batches WHERE hash=?').get(hash(req.file.buffer))});
}));
app.post('/api/imports/:id/inspect-sheet',requireRole('operator'),wrap((req,res)=>{
  const input=z.object({sheet:z.string().max(100),headerRow:z.number().int().min(1).optional()}).strict().parse(req.body);
  const row=db.prepare('SELECT path FROM uploads WHERE id=? AND user_id=?').get(z.string().uuid().parse(req.params.id),req.user.id) as {path:string}|undefined;
  if(!row||!existsSync(row.path))throw fail(404,'File unggahan tidak ditemukan atau telah kedaluwarsa.');
  const book=readBook(readFileSync(row.path)),s=inspectSheet(book,input.sheet,input.headerRow);
  res.json({...s,hidden:!!book.Workbook?.Sheets?.[book.SheetNames.indexOf(s.name)]?.Hidden,savedProfile:savedImportProfile(req.user.id,s.headers)});
}));
app.post('/api/imports',requireRole('operator'),wrap((req,res)=> {
  const input=z.object({uploadId:z.string().uuid(),sheet:z.string().max(100),mapping:z.record(z.string(),z.string()),headerRow:z.number().int().min(1),includeHidden:z.boolean().optional(),includeCompanions:z.boolean().optional(),profileName:z.string().trim().min(2).max(100).optional()}).parse(req.body);
  const row=db.prepare('SELECT * FROM uploads WHERE id=? AND user_id=?').get(input.uploadId,req.user.id) as any;
  if(!row||!existsSync(row.path)) throw fail(404,'File unggahan tidak ditemukan atau telah kedaluwarsa.');
  const bytes=readFileSync(row.path), book=readBook(bytes);
  const sheetIndex=book.SheetNames.indexOf(input.sheet);
  if(book.Workbook?.Sheets?.[sheetIndex]?.Hidden&&!input.includeHidden) throw fail(400,'Konfirmasi pemakaian sheet tersembunyi diperlukan.');
  res.json(commitImport(req.user,bytes,row.name,input.sheet,input.mapping,input.headerRow,input.includeCompanions??false,input.profileName));
}));
app.post('/api/imports/:id/complete',requireRole('operator'),wrap((req,res)=> {
  const batchId=z.string().uuid().parse(req.params.id);
  const input=z.object({apply:z.boolean(),planHash:z.string().optional()}).strict().parse(req.body);
  res.json(completeImport(req.user,batchId,input.apply,input.planHash));
}));
app.post('/api/imports/sample',requireRole('operator'),wrap((req,res)=> {
  if(process.env.ARUS_SAMPLE_ENABLED==='0') throw fail(404,'Data contoh tidak diaktifkan.');
  const file=sampleFile();
  if(!sampleAvailable(file))throw fail(404,'File contoh tidak tersedia. Gunakan unggah Excel.');
  const bytes=file?readFileSync(file):workSampleWorkbook(),inspection=inspectBook(bytes),sourceHash=hash(bytes);
  const details=inspection.sheets.find(sheet=>sheet.name===inspection.suggestedSheet&&!sheet.hidden);
  if(!details)throw fail(400,'File contoh tidak memiliki sheet sumber yang terlihat.');
  if(db.prepare('SELECT id FROM batches WHERE hash=? AND sheet=?').get(sourceHash,details.name)&&!req.body?.confirmRepeat) throw fail(409,'File contoh sudah pernah diimpor. Konfirmasi impor ulang melalui unggah Excel atau gunakan batch yang ada.');
  const name=file?safeName(path.basename(file)):workSampleName;
  const uploadId=id(),filePath=path.join(dataDir,'uploads',uploadId+'.bin');
  writeFileSync(filePath,bytes);
  let imported;
  try {
    db.prepare('INSERT INTO uploads VALUES(?,?,?,?,?,?)').run(uploadId,req.user.id,name,sourceHash,filePath,now());
    imported=commitImport(req.user,bytes,name,details.name,details.mapping,details.headerRow,!!inspection.companions.length);
  } catch(error) {
    db.prepare('DELETE FROM uploads WHERE id=?').run(uploadId);
    unlinkSync(filePath);
    throw error;
  }
  res.json(imported);
}));
const supplementSchema=z.object(Object.fromEntries(['datePT','dateSTOP','numberPT','numberSTOP','spkFull','supervisorTitle','makerName','makerTitle','party1Name','party1Title','party2Name','party2Title','attachmentReference','correctionReason'].map(k=>[k,z.string().max(800)])) as Record<string,z.ZodString>).strict();
function checkSourceLetterFields(work:Work, supplement:Record<string,string|undefined> = {}) {
  const date=letterDate(work).value;
  if(Object.entries(supplement).some(([field,value])=>isLetterDate(field)&&value!==undefined&&value!==date))throw fail(400,'Tanggal BA mengikuti kolom tanggal pada file Excel.');
  for(const kind of kinds('paket'))if(usesCiriSource(work,kind)){
    const field=kind==='pt'?'numberPT':'numberSTOP',fields=ciriDateAndNumber(work,kind);
    if(supplement[field]!==undefined&&supplement[field]!==fields[field])throw fail(400,'Nomor BA CIRI FIX mengikuti baris sumber Excel.');
  }
}
const assetSchema=z.object({type:z.string().trim().min(1).max(60),state:z.enum(['unknown','present','na']),quantity:z.number().finite().nullable(),unit:z.string().max(20),detail:z.string().max(300),transformers:z.array(z.object({quantity:z.number().finite(),capacity:z.number().finite()})).max(10).optional()}).strict();
app.post('/api/records/shared-data',requireRole('operator'),wrap((req,res)=>{
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS),revisions:z.record(z.string(),z.number().int()),mode:modeSchema,supplement:supplementSchema.partial(),fillEmptyOnly:z.boolean().default(true),fromProfiles:z.boolean().default(true),apply:z.boolean().default(false),planHash:z.string().optional()}).strict().parse(req.body);
  res.json(transaction(()=>{
    const works=[...new Set(input.ids)].map(recordId=>accessibleWork(req,recordId));
    for(const w of works){noActiveJob(w);if(input.revisions[w.id]!==w.revision)throw fail(409,'Data berubah. Muat ulang sebelum memeriksa isian bersama.');}
    const plan=sharedDataPlan(req.user.id,works,{mode:input.mode,supplement:input.supplement,fillEmptyOnly:input.fillEmptyOnly});
    if(input.apply){
      if(input.planHash!==plan.planHash)throw fail(409,'Data atau master berubah. Periksa kembali pratinjau isian bersama.');
      for(const change of plan.changes){
        const w=works.find(w=>w.id===change.id)!;
        for(const f of change.fields){
          const patch={[f.field]:f.after};
          markManualNames(w,patch);
          applySupplement(w,patch);
        }
        w.revision++;w.approval=null;w.submitted=false;w.reviews={};saveWork(w);
      }
      audit(req.user.id,'records.shared',input.ids.join(','),{count:plan.count,changes:plan.changes,mode:input.mode});
    }
    return {...plan,applied:input.apply};
  }));
}));
app.patch('/api/records/:id',requireRole('operator'),wrap((req,res)=> {
  const work=accessibleWork(req,String(req.params.id));noActiveJob(work);
  const mode=modeSchema.parse(req.query.mode??'paket'),hadNoAssets=!!work.noInstalledAssets;
  const input=z.object({revision:z.number().int(),supplement:supplementSchema.partial().optional(),supplementReason:z.string().max(1000).optional(),assets:z.array(assetSchema).min(1).max(30).optional(),assetsConfirmed:z.boolean().optional(),noInstalledAssets:z.boolean().optional(),corrections:z.record(z.string(),z.union([z.string().max(1500),z.number().finite(),z.null()])).optional(),reason:z.string().max(1000).optional()}).strict().parse(req.body);
  if(input.revision!==work.revision) throw fail(409,'Data berubah di sesi lain. Muat ulang sebelum menyimpan.');
  checkSourceLetterFields(work,input.supplement);
  if(input.assets&&new Set(input.assets.map(a=>a.type)).size!==input.assets.length)throw fail(400,'Jenis aktiva tidak boleh berulang.');
  if(input.corrections) {
    if(!input.reason||input.reason.trim().length<10)throw fail(400,'Koreksi sumber memerlukan alasan minimal 10 karakter.');
    for(const key of Object.keys(input.corrections))if(!SOURCE_FIELDS.some(([f])=>f===key))throw fail(400,'Field koreksi tidak dikenal.');
    if(kinds('paket').some(kind=>usesCiriSource(work,kind))&&['sequence','ulp'].some(field=>Object.hasOwn(input.corrections!,field)))throw fail(400,'NO dan ULP CIRI FIX mengikuti baris sumber Excel.');
    if(Object.hasOwn(input.corrections,'startDate')||Object.hasOwn(input.corrections,'endDate'))throw fail(400,'Tanggal BA mengikuti kolom tanggal pada file Excel.');
    const raw={...work.raw,...input.corrections} as RawWork;
    if(!canAccess(req.user,raw.ulp))throw fail(403,'ULP koreksi di luar akses.');
    work.sourceRaw??=structuredClone(work.raw);work.raw=raw;
  }
  if(input.supplement)markManualNames(work,input.supplement);
  const supplementChanges=input.supplement?applySupplement(work,input.supplement):[];
  if(input.assets)work.assets=input.assets;
  if(input.assetsConfirmed!==undefined)work.assetsConfirmed=input.assetsConfirmed;
  if(input.noInstalledAssets===true){
    if(!allowsNoInstalledAssets(work,mode))throw fail(400,'Pernyataan tanpa aktiva tersedia untuk pekerjaan CIRI FIX.');
    if(hasAssetEvidence(work))throw fail(400,'Ada aktiva atau volume sumber yang perlu diperiksa sebelum menyatakan tidak ada aktiva terpasang.');
    work.noInstalledAssets=true;work.assetsConfirmed=true;
  }else if(hadNoAssets&&(input.noInstalledAssets===false||input.assetsConfirmed===false||hasAssetEvidence(work))){
    delete work.noInstalledAssets;
    if(input.assetsConfirmed!==true)work.assetsConfirmed=false;
  }
  work.revision++;work.approval=null;work.submitted=false;work.reviews={};saveWork(work);
  audit(req.user.id,'record.updated',work.id,{revision:work.revision,fields:Object.keys(input),reason:input.reason,supplementChanges,supplementReason:input.supplementReason,...(hadNoAssets!==!!work.noInstalledAssets?{noInstalledAssets:!!work.noInstalledAssets}:{})});
  res.json(recordView(work,records(),mode));
}));
app.post('/api/records/bulk',requireRole('operator'),wrap((req,res)=> {
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS),supplement:supplementSchema.partial(),revisions:z.record(z.string(),z.number().int()),assetsConfirmed:z.literal(true).optional(),mode:modeSchema.default('paket')}).parse(req.body);
  const count=transaction(()=>{
    const works=[...new Set(input.ids)].map(recordId=>accessibleWork(req,recordId));
    for(const w of works){
      noActiveJob(w);
      if(input.revisions[w.id]!==w.revision)throw fail(409,'Salah satu record telah berubah. Muat ulang.');
      checkSourceLetterFields(w,input.supplement);
      if(input.assetsConfirmed){
        const problem=assetConfirmationProblems(w,allowsNoInstalledAssets(w,input.mode))[0];
        if(problem)throw fail(400,`WO ${w.raw.wo} · baris ${w.sourceRow}. ${problem.message}`);
      }
    }
    for(const w of works){markManualNames(w,input.supplement);applySupplement(w,input.supplement);if(input.assetsConfirmed)w.assetsConfirmed=true;w.revision++;w.approval=null;w.submitted=false;w.reviews={};saveWork(w);}
    audit(req.user.id,'records.bulk',input.ids.join(','),{count:works.length,fields:Object.keys(input.supplement),assetsConfirmed:input.assetsConfirmed??false});
    return works.length;
  });
  res.json({count});
}));
app.post('/api/records/:id/review',requireRole('reviewer'),wrap((req,res)=> {
  const work=accessibleWork(req,String(req.params.id));noActiveJob(work);
  const input=z.object({code:z.string(),field:z.string(),reason:z.string().trim().min(REVIEW_REASON_MIN_LENGTH,`Tulis alasan pemeriksaan minimal ${REVIEW_REASON_MIN_LENGTH} karakter.`).max(REVIEW_REASON_MAX_LENGTH),mode:modeSchema,revision:z.number().int()}).parse(req.body);
  if(input.revision!==work.revision)throw fail(409,'Data berubah. Muat ulang.');
  const issue=recordView(work,records(),input.mode).issues.find(i=>i.code===input.code&&i.field===input.field&&i.severity==='review');
  if(!issue)throw fail(400,'Temuan pemeriksaan tidak tersedia.');
  if(input.code==='V-08'&&!work.assets.some(a=>a.state==='present'&&(a.quantity??0)>0))throw fail(400,'Lengkapi aktiva realisasi sebelum menerima volume nol.');
  work.reviews[input.code+':'+input.field]={reason:input.reason,by:req.user.id,at:now(),fingerprint:issue.fingerprint};
  work.approval=null;work.submitted=false;work.revision++;saveWork(work);
  audit(req.user.id,'record.reviewed',work.id,{code:input.code,field:input.field,reason:input.reason});
  res.json(recordView(work,records(),input.mode));
}));
app.post('/api/records/:id/submit',requireRole('operator'),wrap((req,res)=> {
  const work=accessibleWork(req,String(req.params.id));noActiveJob(work);const mode=modeSchema.parse(req.body.mode);
  if(req.body.revision!==work.revision)throw fail(409,'Data berubah. Muat ulang.');
  if(recordView(work,records(),mode).issues.some(i=>i.severity==='error'||(i.severity==='review'&&!i.resolved)))throw fail(400,'Selesaikan validasi dan pemeriksaan sebelum mengajukan.');
  work.submitted=true;work.approval=null;saveWork(work);audit(req.user.id,'record.submitted',work.id,{mode});res.json({ok:true});
}));
app.post('/api/records/:id/approve',requireRole('reviewer'),wrap(async(req,res)=> {
  const work=accessibleWork(req,String(req.params.id));noActiveJob(work);const mode=modeSchema.parse(req.body.mode);
  if(req.body.revision!==work.revision)throw fail(409,'Data berubah. Muat ulang.');
  if(!work.submitted)throw fail(400,'Record belum diajukan oleh Operator.');
  const view=recordView(work,records(),mode);
  if(view.issues.some(i=>i.severity==='error'||(i.severity==='review'&&!i.resolved)))throw fail(400,'Record belum memenuhi syarat.');
  const expectedHash=approvalHash(work,mode);
  for(const kind of mode==='paket'?['pt','stop'] as const:[mode]) await renderPDF(snapshot(work,mode) as DocumentSnapshot,kind,true);
  const currentWork=accessibleWork(req,work.id);
  if(currentWork.revision!==work.revision||approvalHash(currentWork,mode)!==expectedHash)throw fail(409,'Data atau acuan berubah selama pemeriksaan PDF. Muat ulang, periksa, lalu setujui kembali.');
  work.approval={hash:expectedHash,by:req.user.id,name:req.user.name,at:now(),mode};
  saveWork(work);audit(req.user.id,'record.approved',work.id,{mode,hash:work.approval.hash,combinedRoles:req.user.roles.includes('operator')});res.json({ok:true});
}));
app.post('/api/records/:id/return',requireRole('reviewer'),wrap((req,res)=> {
  const work=accessibleWork(req,String(req.params.id));noActiveJob(work);
  const input=z.object({reason:z.string().trim().min(10).max(1000)}).parse(req.body);
  work.approval=null;work.submitted=false;work.revision++;saveWork(work);audit(req.user.id,'record.returned',work.id,input);res.json({ok:true});
}));
app.get('/api/records/:id/preview',wrap(async(req,res)=> {
  const work=accessibleWork(req,String(req.params.id));const kind=z.enum(['pt','stop']).parse(req.query.kind??'pt');
  const mode=modeSchema.parse(req.query.mode??'paket');
  const revision=z.coerce.number().int().nonnegative().optional().parse(req.query.revision);
  if(revision!==undefined&&revision!==work.revision)throw fail(409,'Data berubah. Muat ulang sebelum memeriksa surat.');
  if(!kinds(mode).includes(kind))throw fail(400,'Jenis surat tidak sesuai dengan pilihan proses.');
  const p=profileFor(work)||{id:'unknown',ulp:String(work.raw.ulp),company:'PT. PLN (PERSERO)',division:'[unit belum diisi]',up3:'[UP3 belum diisi]',office:'',city:'',code:'',organizationKey:'',version:0,confirmed:false,unitsConfirmed:false};
  const bytes=await renderPDF({...snapshot(work,mode),profile:p} as DocumentSnapshot,kind,false);
  res.type('pdf').set('Cache-Control','no-store').send(bytes);
}));
app.get('/api/reports/validation',wrap((req,res)=> {
  const all=records(req.user),mode=modeSchema.parse(req.query.mode??'paket');
  const lines=[['record_id','sheet','baris','ULP','WO','aturan','tingkat','field','pesan','terselesaikan','alasan']];
  for(const work of all)for(const issue of recordView(work,all,mode).issues)lines.push([work.id,work.sourceSheet,String(work.sourceRow),String(work.raw.ulp),String(work.raw.wo),issue.code,issue.severity,issue.field,issue.message,String(issue.resolved),issue.decision?.reason??'']);
  res.type('csv').attachment('laporan-validasi.csv').send('\ufeff'+lines.map(l=>l.map(csvCell).join(',')).join('\r\n'));
}));
const profileSchema=z.object({pendingTemplateSource:z.object({id:z.string().min(1).max(100),version:z.number().int()}).strict().optional(),expectedVersion:z.number().int().optional(),ulp:z.string().min(2).max(100),company:z.string().trim().min(2).max(120),division:z.string().trim().min(2).max(120),up3:z.string().trim().min(2).max(120),office:z.string().max(180),city:z.string().max(80),code:z.string().max(20),organizationKey:z.string().min(2).max(100),confirmed:z.boolean(),unitsConfirmed:z.boolean(),validFrom:z.unknown().optional(),validUntil:z.unknown().optional(),officials:z.unknown().optional()}).strict();
function invalidateMaster(ulp?:string) {for(const w of records())if(!ulp||w.raw.ulp===ulp){noActiveJob(w);w.approval=null;w.submitted=false;w.reviews={};w.revision++;saveWork(w);}}
app.put('/api/profiles/:id',requireRole('admin'),wrap((req,res)=> {
  const p=profiles().find(p=>p.id===String(req.params.id));if(!p||!canAccess(req.user,p.ulp))throw fail(404,'Profil tidak ditemukan.');
  const {expectedVersion,pendingTemplateSource,validFrom,validUntil,officials,...input}=profileSchema.parse(req.body);
  if(pendingTemplateSource){const source=getTemplateById(pendingTemplateSource.id);if(!source||!source.active||source.deleted||source.version!==pendingTemplateSource.version)throw fail(409,'Template sumber usulan profil berubah atau tidak aktif. Muat ulang usulan sebelum menyimpan.');}
  if(expectedVersion!==undefined&&expectedVersion!==p.version)throw fail(409,'Profil berubah. Buka ulang profil sebelum menyimpan.');
  if(input.ulp!==p.ulp)throw fail(400,'ULP profil tidak dapat diubah.');
  if(input.confirmed&&(!allowed(req.user,'reviewer')||!input.office.trim()||!input.code.trim()||!input.city.trim()))throw fail(400,'Pengesahan identitas memerlukan peran Pemeriksa, kantor, kota, dan kode ULP.');
  const next:Profile={...p,...input,version:p.version+1};
  transaction(()=>{invalidateMaster(p.ulp);db.prepare('UPDATE profiles SET data=? WHERE id=?').run(JSON.stringify(next),p.id);audit(req.user.id,'profile.versioned',p.id,{before:p,after:next,sourceTemplate:pendingTemplateSource});});
  res.json(profileIdentity(next));
}));
app.put('/api/templates/:kind',requireRole('admin'),requireRole('reviewer'),wrap((req,res)=> {
  const kind=z.enum(['pt','stop']).parse(req.params.kind);
  const input=z.object({title:z.string().trim().min(10).max(180),active:z.boolean(),expectedVersion:z.number().int().optional()}).strict().parse(req.body);
  const previous=templates().find(t=>t.kind===kind)!;
  if(previous.deleted)throw fail(404,'Template sudah dihapus. Tambahkan template baru melalui unggahan.');
  if(input.expectedVersion!==undefined&&input.expectedVersion!==previous.version)throw fail(409,'Template berubah. Buka kembali sebelum menyimpan.');
  const next:Template={...previous,kind,title:input.title,active:input.active,version:previous.version+1,approvedBy:req.user.id,approvedAt:now()};
  const saved=transaction(()=>{invalidateMaster();const saved=saveTemplate(next,true);audit(req.user.id,'template.versioned',kind,{before:previous,after:saved});return saved;});res.json(publicTemplate(saved,req.user));
}));
app.post('/api/jobs/history-preview',wrap((req,res)=> {
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(1000)}).strict().parse(req.body);
  res.json(historyPreview(req.user,input.ids));
}));
app.delete('/api/jobs/history',wrap((req,res)=> {
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(1000),planHash:z.string().length(64),confirmed:z.literal(true)}).strict().parse(req.body);
  res.json(deleteHistory(req.user,input.ids,input.planHash));
}));
app.post('/api/jobs',requireRole('reviewer'),wrap((req,res)=> {
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS),mode:modeSchema}).parse(req.body);
  res.json(createJob(req.user,[...new Set(input.ids)].map(r=>accessibleWork(req,r)),input.mode));
}));
app.post('/api/jobs/:id/retry',requireRole('reviewer'),wrap((req,res)=> {const job=getJob(String(req.params.id));if(!job||!jobAllowed(job,req.user))throw fail(404,'Job tidak ditemukan.');if(!['failed','partial_failed'].includes(job.status))throw fail(400,'Hanya job gagal yang dapat diulang.');if(!runJob(job.id))throw fail(409,'Data impor untuk pekerjaan yang gagal sudah dihapus.');db.prepare('DELETE FROM job_history_hidden WHERE user_id=? AND job_id=?').run(req.user.id,job.id);audit(req.user.id,'job.retry',job.id);res.json({ok:true});}));
app.get('/api/jobs/:id',wrap((req,res)=> {const job=getJob(String(req.params.id));if(!job||!jobAllowed(job,req.user))throw fail(404,'Job tidak ditemukan.');const artifacts=db.prepare('SELECT id,record_id,kind,name,format FROM artifacts WHERE job_id=?').all(job.id);res.json({...job,artifacts,canRetry:canRetryJob(job)});}));
app.get('/api/jobs/:id/download',wrap((req,res)=> {
  const job=getJob(String(req.params.id));if(!job||!jobAllowed(job,req.user))throw fail(404,'Job tidak ditemukan.');
  if(['queued','running'].includes(job.status))throw fail(409,'Job masih berjalan.');
  const layout=z.enum(['all','monthly']).default('all').parse(req.query.layout);
  const {name,files}=jobDownload(job,layout);
  if(!files.length)throw fail(409,'Belum ada dokumen yang dapat diunduh.');
  if(files.some(file=>!existsSync(file.path)))throw fail(410,'Sebagian file telah melewati masa simpan. ZIP lengkap tidak tersedia; metadata tetap ada di riwayat.');
  res.attachment(name);
  const zip=new ZipArchive({zlib:{level:6}});
  zip.on('error',error=>res.destroy(error));
  zip.on('warning',error=>res.destroy(error));
  res.on('close',()=>{if(!res.writableFinished)zip.abort();});
  zip.pipe(res);
  for(const file of files)zip.file(file.path,{name:file.name});
  audit(req.user.id,'job.downloaded',job.id,{layout});
  void zip.finalize().catch(error=>res.destroy(error));
}));
app.get('/api/files/:id',wrap((req,res)=> {
  const row=db.prepare('SELECT * FROM artifacts WHERE id=?').get(String(req.params.id)) as any;
  if(!row)throw fail(404,'File tidak ditemukan.');
  const job=getJob(row.job_id);if(!job||!jobAllowed(job,req.user))throw fail(404,'File tidak ditemukan.');
  if(!existsSync(row.path))throw fail(410,'File melewati masa simpan; metadata tetap tersedia.');
  audit(req.user.id,'document.downloaded',row.id);res.type(row.format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf').attachment(row.name).sendFile(row.path);
}));
const userSchema=z.object({name:z.string().trim().min(2).max(80),email:z.string().email().max(150),password:z.string().min(10).max(200),roles:z.array(z.enum(['operator','reviewer','admin'])).min(1),units:z.array(z.string().min(1)).min(1)});
app.get('/api/admin/users',requireRole('admin'),wrap((_req,res)=>res.json((db.prepare('SELECT * FROM users ORDER BY name').all() as any[]).map(publicUser))));
app.post('/api/admin/users',requireRole('admin'),wrap((req,res)=> {const input=userSchema.parse(req.body),userId=id();db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(userId,input.email.toLowerCase(),input.name,passwordHash(input.password),JSON.stringify(input.roles),JSON.stringify(input.units));audit(req.user.id,'account.created',userId,{roles:input.roles,units:input.units});res.json({id:userId});}));
app.put('/api/admin/users/:id',requireRole('admin'),wrap((req,res)=> {
  const input=z.object({name:z.string().trim().min(2).max(80),roles:z.array(z.enum(['operator','reviewer','admin'])).min(1),units:z.array(z.string().min(1)).min(1),password:z.string().min(10).max(200).optional()}).strict().parse(req.body);
  const target=db.prepare('SELECT * FROM users WHERE id=?').get(String(req.params.id)) as any;
  if(!target)throw fail(404,'Pengguna tidak ditemukan.');
  if(target.id===req.user.id&&!input.roles.includes('admin'))throw fail(400,'Admin tidak dapat menghapus peran Admin dari akunnya sendiri.');
  transaction(()=>{db.prepare('UPDATE users SET name=?,roles=?,units=?,password=? WHERE id=?').run(input.name,JSON.stringify(input.roles),JSON.stringify(input.units),input.password?passwordHash(input.password):target.password,target.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);audit(req.user.id,'account.access_updated',target.id,{roles:input.roles,units:input.units,passwordReset:!!input.password});});res.json({ok:true});
}));
app.get('/api/admin/audit',requireRole('admin'),wrap((_req,res)=>res.json(db.prepare('SELECT audit.*,users.name AS actor_name FROM audit LEFT JOIN users ON users.id=audit.actor ORDER BY audit.created DESC LIMIT 150').all())));
app.put('/api/admin/settings',requireRole('admin'),wrap((req,res)=> {const input=z.object({files:z.number().int().min(1).max(3650),audit:z.number().int().min(365).max(3650)}).strict().parse(req.body);db.prepare("UPDATE settings SET value=? WHERE key='retention'").run(JSON.stringify(input));audit(req.user.id,'settings.updated','retention',input);res.json(input);}));
app.put('/api/admin/numbering',requireRole('admin'),requireRole('reviewer'),wrap((req,res)=> {
  const input=z.object({pt:z.string().min(10).max(180),stop:z.string().min(10).max(180),width:z.number().int().min(1).max(8),confirmed:z.boolean()}).strict().parse(req.body);
  for(const pattern of [input.pt,input.stop])if(!pattern.includes('{seq}')||!pattern.includes('{code}')||!pattern.includes('{year}')||!pattern.includes('{month}')||/\{(?!seq\}|code\}|year\}|month\})/.test(pattern))throw fail(400,'Pola harus memuat {seq}, {code}, {month}, {year}; token lain tidak didukung.');
  db.prepare("UPDATE settings SET value=? WHERE key='numbering'").run(JSON.stringify(input));audit(req.user.id,'numbering.updated','workspace',input);res.json(input);
}));
app.post('/api/records/number-plan',requireRole('operator'),wrap((req,res)=> {
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS),mode:modeSchema,strategy:z.enum(['continue','manual','excel']).default('manual'),startPT:z.number().int().min(1).max(99999999).default(1),startSTOP:z.number().int().min(1).max(99999999).default(1),apply:z.boolean(),planHash:z.string().optional()}).strict().parse(req.body);
  const policy=JSON.parse((db.prepare("SELECT value FROM settings WHERE key='numbering'").get() as any).value);
  const works=[...new Set(input.ids)].map(recordId=>accessibleWork(req,recordId)),registry=usedSequences(),used=registry.sequences,counters=new Map<string,number>(),unique=new Set<string>();
  if(input.strategy!=='excel'&&!policy.confirmed&&works.some(w=>kinds(input.mode).some(kind=>!usesCiriSource(w,kind))))throw fail(400,'Pola nomor belum disahkan di Pengaturan. Nomor lengkap juga dapat diisi manual per surat.');
  const items=works.map(work=> {
    const w={...work,supplement:letterSupplement(work)};
    noActiveJob(w);const p=profileFor(w);
    const item={id:w.id,wo:w.raw.wo,revision:w.revision,ulp:String(w.raw.ulp),numbering:{...w.numbering},attachmentReference:w.supplement.attachmentReference,numberPT:w.supplement.numberPT,numberSTOP:w.supplement.numberSTOP};
    for(const kind of kinds(input.mode)) {
      if(usesCiriSource(w,kind))continue;
      if(!p?.confirmed||!p.code)throw fail(400,`Profil/kode ULP ${w.raw.ulp} belum disahkan.`);
      const date=kind==='pt'?w.supplement.datePT:w.supplement.dateSTOP;
      if(!validDate(date))throw fail(400,`Tanggal BA ${kind} WO ${w.raw.wo} belum diisi dengan benar.`);
      const scope=scopeFor(w,kind),taken=used.get(scope)||new Set<number>();
      if(input.strategy==='continue'&&registry.unknown.has(scope))throw fail(409,'Nomor lama pada kelompok ini belum memiliki urutan yang dapat dibaca. Pilih Tentukan nomor awal setelah memeriksa arsip.');
      if(!counters.has(scope))counters.set(scope,input.strategy==='continue'?Math.max(0,...taken)+1:kind==='pt'?input.startPT:input.startSTOP);
      const sequence=counters.get(scope)!;if(sequence>99999999)throw fail(400,'Nomor urut melebihi batas.');
      const number=input.strategy==='excel'?(kind==='pt'?w.supplement.numberPT:w.supplement.numberSTOP):formatNumber(policy,w,kind,sequence);
      if(!number.trim())throw fail(400,`Nomor ${kind.toUpperCase()} WO ${w.raw.wo} belum tersedia. Isi dari Excel atau pilih cara penomoran lain.`);
      const seq=input.strategy==='excel'?sequenceFor(w,kind,number):sequence;if(seq!==null&&taken.has(seq))throw fail(409,`Nomor urut ${seq} untuk ${w.raw.ulp}, ${kind.toUpperCase()}, tahun ${date.slice(0,4)} sudah digunakan. Ubah nomor awal.`);
      const key=JSON.stringify([p.organizationKey,kind,number]);
      if(unique.has(key)||db.prepare('SELECT id FROM reservations WHERE organization=? AND kind=? AND number=?').get(p.organizationKey,kind,number))throw fail(409,`Nomor ${number} sudah digunakan/berulang. Ubah nomor urut awal.`);
      unique.add(key);if(seq!==null){taken.add(seq);used.set(scope,taken);item.numbering[kind]={number,sequence:seq};}else delete item.numbering[kind];counters.set(scope,sequence+1);
      if(kind==='pt')item.numberPT=number;else item.numberSTOP=number;
    }
    if(item.attachmentReference===w.supplement.numberPT)item.attachmentReference=item.numberPT;
    return item;
  });
  const planHash=hash(JSON.stringify({items,policy,strategy:input.strategy,profiles:works.map(w=>profileFor(w)?.version)}));
  if(input.apply) {
    if(input.planHash!==planHash)throw fail(409,'Data, nomor tersedia, atau pola nomor berubah. Periksa usulan nomor kembali.');
    transaction(()=>{for(const [index,w] of works.entries()){applySupplement(w,{numberPT:items[index].numberPT,numberSTOP:items[index].numberSTOP,attachmentReference:items[index].attachmentReference},{kind:'numbering',label:'Penomoran surat'});w.numbering=items[index].numbering;w.revision++;w.approval=null;w.submitted=false;w.reviews={};saveWork(w);}audit(req.user.id,'records.numbered',works.map(w=>w.id).join(','),{mode:input.mode,strategy:input.strategy,policy});});
  }
  res.json({items,hash:planHash,applied:input.apply,strategy:input.strategy});
}));
installMasterRoutes(app,invalidateMaster);
installCatalogueRoutes(app,{invalidate:invalidateMaster,work:accessibleWork,noActive:noActiveJob});
app.use('/api',(_req,_res,next)=>next(fail(404,'Endpoint tidak ditemukan.')));
app.use((error:any,_req:Request,res:Response,_next:NextFunction)=> {
  if(res.headersSent)return;
  const status=error instanceof z.ZodError?400:error.code==='LIMIT_FILE_SIZE'?413:error.status||400;
  const message=error instanceof z.ZodError?error.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; '):error.code==='LIMIT_FILE_SIZE'?'Ukuran file melebihi 20 MB.':error.message?.includes('UNIQUE constraint failed: users.email')?'Email sudah digunakan.':error.message||'Permintaan tidak dapat diproses.';
  res.status(status).json({error:message});
});
