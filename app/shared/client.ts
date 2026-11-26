import type { WorkView, Profile, Template, User } from './domain';
import {workLabel} from './domain';
import type {ImportMapping} from './import-mapping';
export type Batch={id:string;name:string;sheet:string;created:string;excluded:number;hash:string;mapping?:ImportMapping};
export type JobView={id:string;created:string;status:string;mode:string;completed:number;total:number;canDelete?:boolean;legacyHidden?:boolean;items:{status:string;error?:string;work:{id:string;wo:string;customer:string;ulp:string}}[]};
export type Numbering={pt:string;stop:string;width:number;confirmed:boolean};
export type Workspace={sampleAvailable:boolean;records:WorkView[];batches:Batch[];profiles:Profile[];templates:Template[];templateOptions?:Template[];jobs:JobView[];metrics?:{generatedPDFs:number};settings:{files:number;audit:number};numbering:Numbering};
export const emptyWorkspace:Workspace={sampleAvailable:false,records:[],batches:[],profiles:[],templates:[],jobs:[],metrics:{generatedPDFs:0},settings:{files:90,audit:365},numbering:{pt:'{seq}.BA.PT/ULP-{code}/{month}/{year}',stop:'{seq}.BA.STOP/ULP-{code}/{month}/{year}',width:3,confirmed:false}};
export function toJobView(job:any):JobView {return {...job,items:job.items.map((item:any)=>{if(item.work)return {...item,work:{...item.work,customer:item.work.customer||'WO '+item.work.wo}};const w=item.snapshot.work;return {status:item.status,error:item.error,work:{id:w.id,wo:String(w.raw.wo),customer:workLabel(w),ulp:String(w.raw.ulp)}};})};}
export async function api<T=any>(url:string,options:RequestInit={}):Promise<T> {
  const headers=new Headers(options.headers);
  headers.set('X-Requested-With','arus');
  if(options.body&&!(options.body instanceof FormData))headers.set('Content-Type','application/json');
  const response=await fetch('/api'+url,{...options,headers,credentials:'same-origin'});
  if(!response.ok){const data=await response.json().catch(()=>({error:'Koneksi gagal. Coba kembali.'})) as {error?:string};throw Object.assign(new Error(data.error||'Permintaan gagal.'),{status:response.status});}
  return response.json() as Promise<T>;
}
export const post=<T=any>(url:string,body:unknown={})=>api<T>(url,{method:'POST',body:JSON.stringify(body)});
export const hasRole=(u:User,role:string)=>u.roles.includes(role as any);
export const timeLabel=(value:string)=>new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(value));
