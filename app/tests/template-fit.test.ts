import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {validate,emptyAssets,emptySupplement} from '../shared/domain.ts';
import type {Template,Work,RawWork} from '../shared/domain.ts';
import {documentFields,requiredLetterFields} from '../shared/document-fields.ts';
import {templateProblems} from '../shared/templates.ts';
import {assessTemplateFit,unrepresentedAssets} from '../shared/template-fit.ts';
import {unresolvedAssetTypes,needsNetworkChoice,needsGarduChoice} from '../shared/asset-scope.ts';
const scratch=mkdtempSync(path.join(tmpdir(),'arus-template-fit-'));process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts'),{db,id,saveTemplate}=await import('../server/store.ts');
const {renderPDF}=await import('../server/pdf.ts'),{mergeValues}=await import('../server/merge-values.ts');
const {sampleSnapshot}=await import('../server/master-samples.ts');
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;let cookie='';
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(scratch,{recursive:true,force:true});});
async function request(url:string,method='GET',body?:unknown){const r=await fetch(base+url,{method,headers:{Cookie:cookie,'X-Requested-With':'arus',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {r,data:await r.json() as any};}
async function ok(url:string,method='GET',body?:unknown){const {r,data}=await request(url,method,body);assert.equal(r.status,200,JSON.stringify(data));return data;}
function layout(kind:'pt'|'stop',asset='{{aktiva}}') {
  const lines=['{{perusahaan}}','{{unit_induk}}','{{up3}} / ULP {{ulp}}','{{kantor}}','BERITA ACARA UJI','{{nomor_surat}}','{{tanggal_ba}}',asset,...(kind==='pt'?['{{nama_pembuat}} / {{jabatan_pembuat}}']:['{{nama_pihak_pertama}} / {{jabatan_pihak_pertama}}','{{nama_pihak_kedua}} / {{jabatan_pihak_kedua}}'])];
  return {format:'builtin' as const,sourceName:'FORMAT SESUAI DATA UJI',sourceHash:'a'.repeat(64),warnings:[],rows:lines.map((text,i)=>({height:20,cells:[{id:'L'+i,text,x:0,width:1}]}))};
}
const pt:Template={id:'fit-pt',kind:'pt',title:'FORMAT PT SESUAI DATA UJI',version:1,active:true,layout:layout('pt')};

test('template requirements follow actual fields; core dates, numbering, signatures and asset coverage remain required',()=>{
  assert.deepEqual(templateProblems(pt.layout!,'pt'),[]);
  assert.deepEqual(requiredLetterFields([pt],'pt'),['datePT','numberPT','makerTitle']);
  assert(documentFields(undefined,'pt','pt').some(([f])=>f==='supervisorTitle'));
  const stop:Template={...pt,kind:'stop',layout:layout('stop')};
  assert(!requiredLetterFields([stop],'stop').includes('spkFull'));assert(!requiredLetterFields([stop],'stop').includes('attachmentReference'));
  const bad=structuredClone(pt.layout!);bad.rows=bad.rows.filter(r=>!r.cells[0].text.includes('nama_pembuat'));assert(templateProblems(bad,'pt').some(p=>p.includes('nama_pembuat')));
  const w=sampleSnapshot(pt).work;
  const subset={...pt,layout:layout('pt','{{rincian_sutr}}')};w.assets.find(a=>a.type==='SKTM')!.state='present';w.assets.find(a=>a.type==='SKTM')!.quantity=.1;
  assert.deepEqual(unrepresentedAssets(w,subset,'pt'),['SKTM']);assert(validate(w,{templates:[subset],duplicate:false,mode:'pt'}).some(i=>i.field==='assetCoverage'));
});

test('only relevant unknown assets block; JTM and transformers require explicit choices; fixed and flowing PDFs agree',async()=>{
  const snapshot=sampleSnapshot(pt),w=snapshot.work;
  w.assets=w.assets.map(a=>a.state==='na'?{...a,state:'unknown',quantity:null}:a);
  assert.deepEqual(unresolvedAssetTypes(w),[]);
  const issues=validate(w,{profile:{...snapshot.profile,confirmed:true,unitsConfirmed:true},templates:[pt],duplicate:false,mode:'pt'});
  assert(!issues.some(i=>i.field==='assets'));
  const pdf=await renderPDF(snapshot,'pt',true);assert(pdf.length>500);
  await renderPDF({...snapshot,templates:[{...pt,layout:layout('pt','{{aktiva}}\nAktiva lain: {{aktiva_lainnya}}')}]},'pt',true);
  const unconfirmed={...snapshot,work:{...w,assetsConfirmed:false}};await assert.rejects(()=>renderPDF(unconfirmed,'pt',true),/V-15/);
  w.assets.find(a=>a.type==='SUTR')!.state='unknown';assert.deepEqual(unresolvedAssetTypes(w),['SUTR']);await assert.rejects(()=>renderPDF(snapshot,'pt',true),/V-15/);
  assert.deepEqual(unresolvedAssetTypes({...w,assets:w.assets.filter(a=>a.type!=='SUTR')}),['SUTR']);
  w.assets.find(a=>a.type==='SUTR')!.state='present';w.raw.jtm=.2;assert(needsNetworkChoice(w.raw,w.assets));assert(validate(w,{templates:[pt],duplicate:false,mode:'pt'}).some(i=>i.field==='jtm'));await assert.rejects(()=>renderPDF(snapshot,'pt',true),/V-15/);
  w.raw.jtm=0;w.raw.trafo100=1;assert(needsGarduChoice(w.raw,w.assets));assert(validate(w,{templates:[pt],duplicate:false,mode:'pt'}).some(i=>i.field==='gardu'));
  w.raw.trafo100=0;
  const extra={...pt,layout:layout('pt','{{rincian_sutr}}\n{{aktiva_lainnya}}')};
  w.assets.find(a=>a.type==='SUTM')!.state='present';w.assets.find(a=>a.type==='SUTM')!.quantity=.2;
  const values=mergeValues({...snapshot,templates:[extra]},'pt',d=>d);assert.match(values.aktiva_lainnya,/SUTM : 0,200 KMS/);await renderPDF({...snapshot,templates:[extra]},'pt',true);
});

test('minimum WO import can use a matching template and publish without unrelated fields or thirteen separate asset checks',async()=>{
  const bootstrap=await request('/auth/setup','POST',{name:'FIT ADMIN UJI',email:'fit@arus.test',password:'template-fit-password'});cookie=bootstrap.r.headers.get('set-cookie')!.split(';')[0];
  saveTemplate(pt,true);
  const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['NO WO','ULP','TANGGAL BA PT','NOMOR BA PT','NAMA PEMBUAT','JABATAN PEMBUAT'],['WO-FIT','CIREBON KOTA','2026-11-17','FIT-BA-001','PEMBUAT FIT','TL Teknik']]),'WO');
  const form=new FormData();form.append('file',new Blob([XLSX.write(b,{type:'buffer',bookType:'xlsx'})]),'fit.xlsx');
  const inspected=await(await fetch(base+'/imports/inspect',{method:'POST',headers:{Cookie:cookie,'X-Requested-With':'arus'},body:form})).json() as any,s=inspected.sheets[0];
  await ok('/imports','POST',{uploadId:inspected.id,sheet:s.name,mapping:s.mapping,headerRow:s.headerRow});
  let ws=await ok('/workspace?mode=pt'),w=ws.records[0];
  const p=ws.profiles.find((p:any)=>p.ulp==='CIREBON KOTA'),{id:profileId,version,...body}=p;
  await ok('/profiles/'+profileId,'PUT',{...body,office:'KANTOR UJI',code:'FIT',confirmed:true,unitsConfirmed:true,validFrom:'2026-01-01',validUntil:'2026-12-31',officials:[{name:'PEMBUAT FIT',title:'TL Teknik',role:'maker',validFrom:'2026-01-01',validUntil:'2026-12-31'}]});
  w=(await ok('/workspace?mode=pt')).records[0];
  const assets=w.assets.map((a:any)=>a.type==='SUTR'?{...a,state:'present',quantity:.125}:a);
  w=await ok('/records/'+w.id+'?mode=pt','PATCH',{revision:w.revision,assets,assetsConfirmed:true,supplement:{supervisorTitle:'',spkFull:'#VALUE!',party1Name:'#REF!'}});
  assert.equal(w.raw.customer,null);assert.equal(w.raw.vendor,null);assert(w.assets.filter((a:any)=>a.state==='unknown').length>10);assert.equal(w.status,'ready');
  assert(!w.requiredSupplementFields.includes('supervisorTitle'));assert.equal(w.issues.filter((i:any)=>i.severity!=='info').length,0);
  assert.equal(w.supplement.makerName,'');
  const fit=assessTemplateFit(w,w.profile,pt,'pt','pt');assert.equal(fit.missing,0);assert.equal(fit.review,0);
  assert.equal(fit.fields.find(f=>f.field==='makerName')?.status,'optional');
  await ok('/records/'+w.id+'/submit','POST',{revision:w.revision,mode:'pt'});await ok('/records/'+w.id+'/approve','POST',{revision:w.revision,mode:'pt'});
  const job=await ok('/jobs','POST',{ids:[w.id],mode:'pt'});
  let result:any;for(let n=0;n<100;n++){result=await ok('/jobs/'+job.id);if(result.status==='succeeded'||result.status==='partial_failed'||result.status==='failed')break;await new Promise(r=>setTimeout(r,30));}
  assert.equal(result.status,'succeeded');
  const bytes=await(await fetch(base+'/files/'+result.artifacts[0].id,{headers:{Cookie:cookie}})).arrayBuffer();
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const pdfTask=getDocument({data:new Uint8Array(bytes),useSystemFonts:true}),pdf=await pdfTask.promise;const content=(await(await pdf.getPage(1)).getTextContent()).items.map((i:any)=>i.str).join(' ');assert.match(content,/SUTR: 0,125 KMS/);assert.doesNotMatch(content,/SUTM|SKTM|belum diverifikasi|#VALUE!|#REF!/);await pdfTask.destroy();
  const builtin={...pt,id:'fit-builtin',layout:undefined};saveTemplate(builtin);
  const changed=await ok('/records/templates','POST',{ids:[w.id],revisions:{[w.id]:w.revision},mode:'pt',selection:{pt:'fit-builtin'}});assert.equal(changed.count,1);
  w=(await ok('/workspace?mode=pt')).records[0];assert.equal(w.approval,null);assert(w.issues.some((i:any)=>i.field==='supervisorTitle'));assert(w.issues.some((i:any)=>i.field==='vendor'));
});
