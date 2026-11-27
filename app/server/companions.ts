import * as XLSX from 'xlsx';
import type { Asset, RawWork, Supplement, VolumeSources, Work } from '../shared/domain.ts';
import { ASSET_TYPES, emptySupplement, numberValue, text } from '../shared/domain.ts';
import {applySupplement} from '../shared/supplement-source.ts';
import {workbookVolume} from './workbook-volumes.ts';

type Table={name:string;sheet:XLSX.WorkSheet;columns:Map<string,string>;rows:Map<string,{row:number;values:Record<string,string|number|null>}>;duplicates:Set<string>};
const fields:Partial<Record<keyof Supplement,string>>={datePT:'TANGGAL BA PEMASUKAN',numberPT:'NOMOR BA PEMASUKAN',dateSTOP:'TANGGAL BA STOP',numberSTOP:'NOMOR BA STOP',spkFull:'NOMOR SP/SPK LENGKAP',makerTitle:'JABATAN PEMBUAT',party1Title:'JABATAN PIHAK PERTAMA',party2Title:'JABATAN PIHAK KEDUA',supervisorTitle:'JABATAN PENGOPERASIAN'};
function readTable(book:XLSX.WorkBook,name:string):Table|undefined {
  const sheet=book.Sheets[name],index=book.SheetNames.indexOf(name);
  if(!sheet||book.Workbook?.Sheets?.[index]?.Hidden)return;
  const decode=(pos:string)=>{const m=pos.match(/^([A-Z]+)(\d+)$/);if(!m)throw new Error('Rentang sheet pelengkap tidak valid.');let c=0;for(const ch of m[1])c=c*26+ch.charCodeAt(0)-64;return {r:Number(m[2]),c};};
  const end=decode((sheet['!ref']||'A1').split(':').at(-1)!);
  if(end.c>201)return;
  const column=(n:number)=>{let s='';while(n){const r=(n-1)%26;s=String.fromCharCode(65+r)+s;n=Math.floor((n-1)/26);}return s;};
  let header=0,labels:string[]=[];
  for(let r=1;r<=Math.min(30,end.r);r++){const list=Array.from({length:end.c},(_,c)=>text(sheet[column(c+1)+r]?.v).toUpperCase());if(list.includes('NO WO')){header=r;labels=list;break;}}
  if(!header)return;
  const rows:Table['rows']=new Map(),duplicates=new Set<string>();
  for(let r=header+1;r<=Math.min(end.r,10002);r++) {
    const values:Record<string,string|number|null>={};
    for(let c=0;c<labels.length;c++)if(labels[c]){
      const cell=sheet[column(c+1)+r];
      if(cell?.t==='e'||(cell?.f&&(cell.v===null||cell.v===undefined)))values[labels[c]]='#ERROR!';
      else if(labels[c].startsWith('TANGGAL')&&typeof cell?.v==='number') {
        const d=Number.isFinite(cell.v)?XLSX.SSF.parse_date_code(cell.v,{date1904:!!book.Workbook?.WBProps?.date1904}):null;
        values[labels[c]]=d?`${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}`:'#ERROR!';
      }else {const value=typeof cell?.v==='number'?cell.v:text(cell?.v);const match=labels[c].startsWith('TANGGAL')?text(value).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/):null;values[labels[c]]=match?`${match[3]}-${match[2].padStart(2,'0')}-${match[1].padStart(2,'0')}`:value;}
    }
    const wo=text(values['NO WO']);if(!wo)continue;
    if(rows.has(wo))duplicates.add(wo);
    rows.set(wo,{row:r,values});
  }
  return {name,sheet,columns:new Map(labels.map((label,index)=>[label,column(index+1)])),rows,duplicates};
}
type Tables={surat?:Table;assets?:Table};
const cache=new WeakMap<XLSX.WorkBook,Tables>();
export function companionTables(book:XLSX.WorkBook) {let result=cache.get(book);if(!result){result={surat:readTable(book,'DATA SURAT'),assets:readTable(book,'AKTIVA DUMMY')??readTable(book,'AKTIVA')};cache.set(book,result);}return result;}
export function companionSummary(book:XLSX.WorkBook) {const tables=companionTables(book);return [tables.surat,tables.assets].filter((t):t is Table=>!!t).map(t=>({name:t.name,count:t.rows.size,duplicates:t.duplicates.size}));}
export function companionValues(book:XLSX.WorkBook,raw:RawWork,unique=true) {
  const tables=companionTables(book),wo=text(raw.wo),supplement:Partial<Supplement>={},assets:Asset[]=[],volumeSources:VolumeSources={},warnings:string[]=[],sources:{name:string;row:number}[]=[];
  if(!unique)return {supplement,assets,volumeSources,warnings:[`WO ${wo} berulang di sheet utama; data pelengkap tidak digabung otomatis.`],sources};
  for(const table of [tables.surat,tables.assets])if(table?.duplicates.has(wo))warnings.push(`WO ${wo} berulang di ${table.name}; isian sheet tersebut perlu diperiksa.`);
  const s=tables.surat&&!tables.surat.duplicates.has(wo)?tables.surat.rows.get(wo):undefined;
  if(s){for(const [field,header] of Object.entries(fields)){const value=text(s.values[header]);if(value.length>800){warnings.push(`${header} untuk WO ${wo} melebihi 800 karakter; lengkapi secara manual.`);continue;}if(value)supplement[field as keyof Supplement]=value;}sources.push({name:tables.surat!.name,row:s.row});}
  const assetTable=tables.assets;
  const a=assetTable&&!assetTable.duplicates.has(wo)?assetTable.rows.get(wo):undefined;
  if(a&&assetTable){
    const otherNA=text(a.values['AKTIVA LAIN']).toUpperCase()==='TIDAK BERLAKU';
    const network:Record<string,string>={'SUTR':'SUTR (KMS)','SUTM':'SUTM (KMS)','SKTM':'SKTM (KMS)','SLTM INDOOR':'SLTM INDOOR','BOX APP 3 FASA':'BOX APP (SET)'};
    for(const type of ASSET_TYPES){
      const asset:Asset={type,state:'unknown',quantity:null,unit:['SUTM','SUTR','SKTM','SLTM INDOOR'].includes(type)?'KMS':type.startsWith('Gardu')||type==='BOX APP 3 FASA'?'SET':'BUAH',detail:''};
      if(network[type]){const n=numberValue(a.values[network[type]]);if(n!==null){asset.quantity=n;asset.state=n>0?'present':'na';}}
      else if(type.startsWith('Gardu')){
        if(text(a.values['JENIS GARDU']).toUpperCase()===type.toUpperCase()){
          asset.state='present';asset.quantity=numberValue(a.values['GARDU (SET)']);
          const quantity=numberValue(a.values['JUMLAH TRAFO']),capacity=numberValue(a.values['KAPASITAS (kVA)'.toUpperCase()]);
          if(quantity!==null&&capacity!==null)asset.transformers=[{quantity,capacity}];
        }else if(otherNA||text(a.values['JENIS GARDU']).toUpperCase()==='TIDAK BERLAKU')asset.state='na';
      }else if(otherNA)asset.state='na';
      const column=assetTable.columns.get(network[type]??'GARDU (SET)');
      if(column&&asset.quantity!==null){
        const source=workbookVolume(assetTable.sheet[column+a.row],asset.unit);
        if(source)volumeSources[type]=source;
      }
      assets.push(asset);
    }
    sources.push({name:tables.assets!.name,row:a.row});
  }
  return {supplement,assets,volumeSources,warnings,sources};
}
export function completeFromCompanions(work:Work,book:XLSX.WorkBook,unique=true) {
  const result=companionValues(book,work.raw,unique),next=structuredClone(work),defaults=emptySupplement();let filled=0;
  for(const [key,value] of Object.entries(result.supplement)){
    const field=key as keyof Supplement;
    if(!value||text(next.supplement[field])&&next.supplement[field]!==defaults[field]||next.supplement[field]===value)continue;
    const source=result.sources.find(s=>s.name==='DATA SURAT'),header=fields[field];
    const column=header?companionTables(book).surat?.columns.get(header):undefined;
    applySupplement(next,{[field]:value},{kind:'excel',label:source?`Excel: ${source.name}, ${column?column+source.row:'baris '+source.row}`:'Excel: DATA SURAT'});
    filled++;
  }
  let assetChanges=0;
  if(!work.assetsConfirmed)for(const imported of result.assets){
    const existing=next.assets.find(a=>a.type===imported.type);
    if(existing?.state!=='unknown'||JSON.stringify(existing)===JSON.stringify(imported))continue;
    Object.assign(existing,imported);assetChanges++;
    const source=result.volumeSources[imported.type];
    if(source)(next.volumeSources??={})[imported.type]=source;
  }
  if(assetChanges)next.assetsConfirmed=false;
  return {work:next,filled,assetChanges,sources:result.sources,warnings:result.warnings};
}
