import type {Kind,Mode,Profile,Template,Work,Supplement} from './domain.ts';
import {documentFields,templateFields} from './document-fields.ts';
import {TEMPLATE_ASSETS} from './templates.ts';
import {CIRI_ORGANIZATION,isCiriTemplate} from './ciri-fix.ts';
import {isLetterDate,isSignerName,letterDate,letterSupplement} from './letter-data.ts';

const value=(v:unknown)=>v===null||v===undefined?'':String(v).trim();
export function printedAssetTypes(template:Template|undefined,kind:Kind):Set<string> {
  const used=templateFields(template,kind),result=new Set<string>();
  for(const [key,type] of TEMPLATE_ASSETS)if(used.has('volume_'+key)||used.has('rincian_'+key)||used.has('kapasitas_'+key))result.add(type);
  if(used.has('rincian_phbtm'))for(const type of ['LBS','TP','CB','VT metering'])result.add(type);
  return result;
}
export function unrepresentedAssets(work:Work,template:Template|undefined,kind:Kind):string[] {
  const used=templateFields(template,kind);
  if(used.has('aktiva')||used.has('aktiva_lainnya'))return [];
  const printed=printedAssetTypes(template,kind);
  return work.assets.filter(a=>a.state==='present'&&!printed.has(a.type)).map(a=>a.type);
}
export type FitField={field:string;label:string;status:'available'|'master'|'missing'|'review'|'optional';source:string};
export function assessTemplateFit(work:Work,profile:Profile|undefined,template:Template|undefined,kind:Kind,mode:Mode) {
  const used=templateFields(template,kind),fields:FitField[]=[],supplement=letterSupplement(work);
  const date=letterDate(work);
  const ciri=isCiriTemplate(template);
  for(const [merge,field,label] of [['nomor_wo','wo','Nomor WO'],['nama_pelanggan','customer','Pelanggan'],['pekerjaan','description','Uraian pekerjaan'],['pelaksana','vendor','Pelaksana']] as const)if(used.has(merge)||field==='wo')fields.push({field,label,status:value(work.raw[field])?'available':'missing',source:value(work.raw[field])?'Data impor':'Lengkapi data pekerjaan'});
  const identity=ciri?{...CIRI_ORGANIZATION,ulp:work.raw.ulp,office:'',confirmed:true}:profile;
  for(const [merge,field,label] of [['perusahaan','company','Perusahaan'],['unit_induk','division','Unit induk'],['up3','up3','UP3'],['ulp','ulp','ULP'],['kantor','office','Kantor'],['kota','city','Kota']] as const)if(used.has(merge))fields.push({field:'profile:'+field,label,status:value(identity?.[field])?(identity?.confirmed?(ciri?'available':'master'):'review'):'missing',source:ciri?(field==='ulp'?'Data impor':'Formulir CIRI FIX'):'Master ULP'});
  for(const [field,label] of documentFields(template,kind,mode)) {
    const current=value(supplement[field]);
    let status:FitField['status']=current?'available':'missing',source=current?(work.supplementSources?.[field]?.label??'Data surat'):'Isi data surat';
    if(current&&(current==='0'||/^#/.test(current))){status='review';source='Nilai surat perlu diperiksa';}
    if(isLetterDate(field))source=date.source?.label??'Periksa kolom tanggal pada file Excel';
    if(isSignerName(field)&&status!=='review'){
      if(!current)status='optional';
      source='Opsional · Diisi manual';
    }
    if(field==='spkFull'&&!current&&value(work.raw.spkPartial)){status='review';source='Nomor parsial pada sumber; perlu konfirmasi';}
    fields.push({field:field as keyof Supplement,label,status,source});
  }
  return {fields,missing:fields.filter(f=>f.status==='missing').length,review:fields.filter(f=>f.status==='review').length,unsupportedAssets:unrepresentedAssets(work,template,kind)};
}
