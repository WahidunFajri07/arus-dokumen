import {formatVolume,type Asset,type Work} from './domain.ts';

export type VolumeFormat = 'legacy'|'source'|'three-decimals';
const lengthFormatter=new Intl.NumberFormat('id-ID',{minimumFractionDigits:3,maximumFractionDigits:3});

export function usesThreeDecimalVolume(unit:string,format:VolumeFormat='three-decimals'):boolean {
  return format==='three-decimals'&&/^(?:KMS?|M|KILOMETER|METER)$/i.test(unit.trim());
}

export function formatAssetVolume(work:Pick<Work,'volumeSources'>,asset:Pick<Asset,'type'|'quantity'|'unit'>,format:VolumeFormat='three-decimals'):string {
  if(asset.quantity===null)return '-';
  if(format==='legacy')return formatVolume(asset.quantity);
  if(usesThreeDecimalVolume(asset.unit,format))return lengthFormatter.format(asset.quantity);
  const source=format==='source'?work.volumeSources?.[asset.type]:undefined;
  return source&&source.quantity===asset.quantity&&source.unit===asset.unit?source.display:String(asset.quantity).replace('.',',');
}
