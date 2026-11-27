import type {CellObject,WorkSheet} from 'xlsx';
import {numberValue,text,type VolumeSources} from '../shared/domain.ts';
import type {ImportMapping} from '../shared/import-mapping.ts';
import {NETWORK_TYPES} from '../shared/asset-scope.ts';

export function workbookVolume(cell:CellObject|undefined,unit:string):VolumeSources[string]|undefined {
  if(!cell||cell.t==='e')return;
  const quantity=numberValue(cell.v);
  if(quantity===null||quantity<0)return;
  // SheetJS formats numeric Excel cells with a dot decimal separator and comma grouping.
  const formatted=text(cell.w);
  const display=typeof cell.v==='number'&&/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(formatted)
    ? formatted.replace(/[.,]/g,separator=>separator==='.'?',':'.')
    : text(cell.v).replace('.',',');
  return {quantity,unit,display};
}

export function mappedVolumeSources(sheet:WorkSheet,row:number,mapping:ImportMapping):VolumeSources {
  const result:VolumeSources={};
  const jtr=mapping.jtr&&workbookVolume(sheet[mapping.jtr+row],'KMS');
  const jtm=mapping.jtm&&workbookVolume(sheet[mapping.jtm+row],'KMS');
  if(jtr)result.SUTR=jtr;
  if(jtm)for(const type of NETWORK_TYPES)result[type]=jtm;
  return result;
}
