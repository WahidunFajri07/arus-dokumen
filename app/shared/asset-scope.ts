import type {Asset,RawWork,Work} from './domain.ts';
import {numberValue} from './domain.ts';

export const NETWORK_TYPES=['SUTM','SKTM','SLTM INDOOR'];
export const GARDU_TYPES=['Gardu Cantol','Gardu Portal','Gardu Tembok'];
export function sourceTransformers(raw:RawWork) {
  return [50,100,160,250].map(capacity=>({capacity,quantity:numberValue(raw[`trafo${capacity}` as keyof RawWork])??0})).filter(t=>t.quantity>0);
}
export function relevantAssetTypes(raw:RawWork,assets:Asset[]):Set<string> {
  const result=new Set(assets.filter(a=>a.state==='present'||(a.state==='unknown'&&(a.quantity??0)>0)).map(a=>a.type));
  if((numberValue(raw.jtr)??0)>0)result.add('SUTR');
  return result;
}
export function unresolvedAssetTypes(work:Pick<Work,'raw'|'assets'>) {
  const relevant=relevantAssetTypes(work.raw,work.assets);
  return [...relevant].filter(type=>{const asset=work.assets.find(a=>a.type===type);return !asset||asset.state==='unknown';});
}
export function needsNetworkChoice(raw:RawWork,assets:Asset[]) {return (numberValue(raw.jtm)??0)>0&&!assets.some(a=>a.state==='present'&&NETWORK_TYPES.includes(a.type)&&(a.quantity??0)>0);}
export function needsGarduChoice(raw:RawWork,assets:Asset[]) {return sourceTransformers(raw).length>0&&!assets.some(a=>a.state==='present'&&GARDU_TYPES.includes(a.type)&&a.transformers?.some(t=>t.quantity>0));}
type AssetRealization=Pick<Work,'raw'|'assets'|'assetsConfirmed'|'noInstalledAssets'>;

export function hasAssetEvidence({raw,assets}:Pick<Work,'raw'|'assets'>) {
  return (numberValue(raw.jtr)??0)>0||(numberValue(raw.jtm)??0)>0||sourceTransformers(raw).length>0||relevantAssetTypes(raw,assets).size>0;
}

export function confirmedNoInstalledAssets(work:AssetRealization,allowed:boolean) {
  return allowed&&work.noInstalledAssets===true&&work.assetsConfirmed&&!hasAssetEvidence(work);
}

export function assetConfirmationProblems(work:AssetRealization,allowNoInstalledAssets=false) {
  const problems:{code:'V-09'|'V-10';field:string;message:string}[]=[];
  const add=(field:string,message:string,code:'V-09'|'V-10'='V-10')=>problems.push({code,field,message});
  if(confirmedNoInstalledAssets(work,allowNoInstalledAssets))return problems;
  const unresolved=unresolvedAssetTypes(work);
  if(unresolved.length)add('assets',`Lengkapi rincian aktiva ${unresolved.join(', ')}.`);
  if(needsGarduChoice(work.raw,work.assets))add('gardu','Pilih jenis gardu dan alokasi trafo dari data sumber.');
  const present=work.assets.filter(a=>a.state==='present');
  if(!present.some(a=>(a.quantity??0)>0))add('assetVolume','Belum ada aktiva realisasi dengan volume positif.');
  for(const a of present){
    if(a.quantity===null||!Number.isFinite(a.quantity)||a.quantity<0||(a.unit!=='KMS'&&!Number.isInteger(a.quantity)))add(a.type,`Volume ${a.type} harus berupa angka nonnegatif${a.unit!=='KMS'?' bulat':''}.`,'V-09');
    if(!a.unit.trim())add(a.type,`Satuan ${a.type} belum diisi.`);
    if(a.type.startsWith('Gardu')&&(!a.transformers?.length||a.transformers.some(t=>!Number.isInteger(t.quantity)||t.quantity<=0||t.capacity<=0||!Number.isFinite(t.capacity))))add(a.type,`Rinci jumlah dan kapasitas trafo untuk ${a.type}.`);
  }
  if(needsNetworkChoice(work.raw,work.assets))add('jtm','JTM positif belum dialokasikan ke SUTM, SKTM, atau SLTM.');
  return problems;
}
export function assetValueIsPending(work:Pick<Work,'raw'|'assets'|'assetsConfirmed'>,type:string) {
  const asset=work.assets.find(a=>a.type===type);
  return asset?.state==='unknown'||!asset ? !work.assetsConfirmed||relevantAssetTypes(work.raw,work.assets).has(type) : false;
}
