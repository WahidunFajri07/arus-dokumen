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
export function assetValueIsPending(work:Pick<Work,'raw'|'assets'|'assetsConfirmed'>,type:string) {
  const asset=work.assets.find(a=>a.type===type);
  return asset?.state==='unknown'||!asset ? !work.assetsConfirmed||relevantAssetTypes(work.raw,work.assets).has(type) : false;
}
