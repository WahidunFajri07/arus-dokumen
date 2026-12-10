import type {Express,Request,Response,NextFunction} from 'express';
import {z} from 'zod';
import type {Work,Template} from '../shared/domain.ts';
import {allowed,kinds,MAX_BATCH_RECORDS} from '../shared/domain.ts';
import {getTemplateById,templates,saveWork,transaction,audit,templateOptions} from './store.ts';
import {setTemplateAvailability,publicTemplate} from './template-catalogue.ts';
import {editableTemplate} from './template-editor.ts';
import {renderPDF} from './pdf.ts';
import {sampleSnapshot} from './master-samples.ts';
import {templateProblems} from '../shared/templates.ts';
import {ciriDateAndNumber,usesCiriSource} from '../shared/ciri-fix.ts';
import {applySupplement} from '../shared/supplement-source.ts';
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
const wrap=(fn:(req:Request,res:Response)=>any)=>(req:Request,res:Response,next:NextFunction)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const admin=(req:Request,_res:Response,next:NextFunction)=>allowed(req.user,'admin')?next():next(fail(403,'Hanya Admin yang dapat mengelola template.'));
type Hooks={invalidate:()=>void;work:(req:Request,id:string)=>Work;noActive:(work:Work)=>void};
export function installCatalogueRoutes(app:Express,hooks:Hooks){
 const find=(req:Request)=>{const t=getTemplateById(String(req.params.id));if(!t||t.deleted)throw fail(404,'Template tidak ditemukan.');return t;};
 app.get('/api/template-library',wrap((req,res)=>res.json(templateOptions().filter(t=>!t.deleted).map(t=>publicTemplate(t,req.user)))));
 app.get('/api/template-library/:id',wrap((req,res)=>res.json(publicTemplate(find(req),req.user))));
 app.get('/api/template-library/:id/editor',admin,wrap((req,res)=>res.json(editableTemplate(publicTemplate(find(req),req.user)))));
 app.get('/api/template-library/:id/preview',wrap(async(req,res)=>{const t=find(req);res.type('application/pdf').send(await renderPDF(sampleSnapshot(t),t.kind,false));}));
 app.post('/api/template-library/:id/status',admin,wrap(async(req,res)=>{
  if(!allowed(req.user,'reviewer'))throw fail(403,'Perubahan status memerlukan Admin dengan peran Pemeriksa.');
  const input=z.object({active:z.boolean(),expectedVersion:z.number().int(),confirmed:z.literal(true)}).strict().parse(req.body),before=find(req);
  if(before.version!==input.expectedVersion)throw fail(409,'Template berubah. Muat ulang sebelum mengubah status.');
  if(input.active){if(before.layout){const errors=templateProblems(before.layout,before.kind);if(errors.length)throw fail(400,errors.join(' '));}await renderPDF(sampleSnapshot(before),before.kind,true);}
  const next=transaction(()=>{const current=find(req);if(current.version!==input.expectedVersion)throw fail(409,'Template berubah saat pemeriksaan. Muat ulang.');if(current.active===input.active)return current;hooks.invalidate();return setTemplateAvailability(current,input.active,req.user);});res.json(publicTemplate(next,req.user));
 }));
 app.delete('/api/template-library/:id',admin,wrap((req,res)=>{
  if(!allowed(req.user,'reviewer'))throw fail(403,'Penghapusan template memerlukan Admin dengan peran Pemeriksa.');const input=z.object({expectedVersion:z.number().int(),confirmed:z.literal(true)}).strict().parse(req.body);
  const next=transaction(()=>{const current=find(req);if(current.version!==input.expectedVersion)throw fail(409,'Template berubah. Periksa ulang sebelum menghapus.');hooks.invalidate();return setTemplateAvailability(current,false,req.user,true);});res.json({ok:true,id:next.id,kind:next.kind,version:next.version});
 }));
 app.post('/api/records/templates',wrap((req,res)=>{
  if(!allowed(req.user,'operator'))throw fail(403,'Pemilihan template memerlukan peran Operator.');
  const input=z.object({ids:z.array(z.string().uuid()).min(1).max(MAX_BATCH_RECORDS),mode:z.enum(['paket','pt','stop']),selection:z.object({pt:z.string().min(1).max(100).optional(),stop:z.string().min(1).max(100).optional()}).strict(),revisions:z.record(z.string(),z.number().int())}).strict().parse(req.body);
  const count=transaction(()=>{
   const selectedKinds=kinds(input.mode),defaults=templates();
   const works=[...new Set(input.ids)].map(id=>hooks.work(req,id));
   for(const work of works){if(work.revision!==input.revisions[work.id])throw fail(409,'Data pekerjaan berubah. Muat ulang dan pilih template kembali.');}
   for(const kind of selectedKinds){const chosen=input.selection[kind],t=chosen?getTemplateById(chosen):undefined;if(!t||!t.active||t.deleted||t.kind!==kind)throw fail(409,`Pilih template ${kind.toUpperCase()} yang aktif.`);}
   const changedIds:string[]=[];
   for(const work of works){
    const changedKinds=selectedKinds.filter(kind=>(work.templateSelection?.[kind]||defaults.find(t=>t.kind===kind)?.id)!==input.selection[kind]);
    if(!changedKinds.length)continue;
    hooks.noActive(work);
    work.templateSelection={...work.templateSelection};
    for(const kind of changedKinds){
     work.templateSelection[kind]=input.selection[kind];
     if(usesCiriSource(work,kind)){
      applySupplement(work,ciriDateAndNumber(work,kind));
      delete work.numbering?.[kind];
     }
    }
    work.revision++;work.approval=null;work.submitted=false;work.reviews={};saveWork(work);
    changedIds.push(work.id);
   }
   if(changedIds.length)audit(req.user.id,'records.templates_selected',changedIds.join(','),{mode:input.mode,selection:input.selection});
   return changedIds.length;
  });res.json({count});
 }));
}
