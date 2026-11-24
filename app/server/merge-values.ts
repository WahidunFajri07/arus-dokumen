import type {DocumentSnapshot} from './pdf.ts';
import type {Kind} from '../shared/domain.ts';
import {dateLabel,formatVolume} from '../shared/domain.ts';
import {TEMPLATE_ASSETS} from '../shared/templates.ts';
import {assetValueIsPending,confirmedNoInstalledAssets} from '../shared/asset-scope.ts';
import {printedAssetTypes} from '../shared/template-fit.ts';
import {templateFields} from '../shared/document-fields.ts';
import {CIRI_ORGANIZATION,isCiriTemplate,usesCiriSource} from '../shared/ciri-fix.ts';
export function mergeValues(snapshot:DocumentSnapshot,kind:Kind,dateProse:(d:string)=>string):Record<string,string> {
 const {work:w,profile}=snapshot,s=w.supplement,date=kind==='pt'?s.datePT:s.dateSTOP;
 const template=snapshot.templates.find(t=>t.kind===kind);
 const p=isCiriTemplate(template)?{...profile,...CIRI_ORGANIZATION}:profile;
 const signerName=(name:string)=>!name.trim()&&usesCiriSource(w,kind,template)?'____________':name;
 const noAssets=confirmedNoInstalledAssets(w,usesCiriSource(w,kind,template))?'Tidak ada aktiva terpasang.':'';
 const assets=noAssets||w.assets.filter(a=>a.state==='present').map(a=>`${a.type}: ${formatVolume(a.quantity)} ${a.unit}${a.transformers?.length?' / '+a.transformers.map(t=>`${t.quantity} x ${formatVolume(t.capacity)} kVA`).join('; '):''}${a.detail?' / '+a.detail:''}`).join('\n');
 const volume=(type:string)=>{const a=w.assets.find(a=>a.type===type);return assetValueIsPending(w,type)?'[belum diverifikasi]':!a||a.state!=='present'?'-':formatVolume(a.quantity);};
 const detail=(type:string)=>{const a=w.assets.find(a=>a.type===type);return `${volume(type)} ${a?.unit||''}${a?.state==='present'&&a.transformers?.length?' / '+a.transformers.map(t=>`${t.quantity} x ${formatVolume(t.capacity)} kVA`).join('; '):''}${a?.state==='present'&&a.detail?' / '+a.detail:''}`.trim();};
 const fixed:Record<string,string>={};for(const [key,type] of TEMPLATE_ASSETS){fixed['volume_'+key]=volume(type);fixed['rincian_'+key]=detail(type);if(type.startsWith('Gardu'))fixed['kapasitas_'+key]=w.assets.find(a=>a.type===type)?.state==='present'?w.assets.find(a=>a.type===type)?.transformers?.map(t=>`${t.quantity} x ${formatVolume(t.capacity)}`).join('; ')||'[belum diverifikasi]':'-';}
 const phbtm=['LBS','TP','CB','VT metering'];fixed.rincian_phbtm=phbtm.map(type=>type+' '+detail(type).replace(/\bBUAH\b/g,'BH')).join(' / ');
 const printed=printedAssetTypes(template,kind);
 fixed.aktiva_lainnya=templateFields(template,kind).has('aktiva')?'':noAssets||w.assets.filter(a=>a.state==='present'&&!printed.has(a.type)).map(a=>a.type+' : '+detail(a.type)).join('\n');
 return {...fixed,nomor_surat:kind==='pt'?s.numberPT:s.numberSTOP,tanggal_ba:dateLabel(date),tanggal_terbilang:dateProse(date),nama_pelanggan:String(w.raw.customer??''),pekerjaan:String(w.raw.description??''),nomor_wo:String(w.raw.wo??''),pelaksana:String(w.raw.vendor??''),nomor_spk:s.spkFull||String(w.raw.spkPartial||''),perusahaan:p.company,unit_induk:p.division,up3:p.up3,ulp:p.ulp,kantor:p.office,kota:p.city,nama_pembuat:signerName(s.makerName),jabatan_pembuat:s.makerTitle,jabatan_pengoperasian:s.supervisorTitle,nama_pihak_pertama:signerName(s.party1Name),jabatan_pihak_pertama:s.party1Title,nama_pihak_kedua:signerName(s.party2Name),jabatan_pihak_kedua:s.party2Title,aktiva:assets,referensi_pt:s.attachmentReference||s.numberPT};
}
