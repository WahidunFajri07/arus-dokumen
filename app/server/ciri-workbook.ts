import * as XLSX from 'xlsx';
import {CIRI_FIX, ciriNumber, ciriSignerTitles} from '../shared/ciri-fix.ts';
import {numberValue, text, type RawWork, type Work,type VolumeSources} from '../shared/domain.ts';
import {normalizeHeader, type ImportHeader, type ImportMapping} from '../shared/import-mapping.ts';
import {applySupplement} from '../shared/supplement-source.ts';
import {workbookVolume} from './workbook-volumes.ts';

const assetColumns = {
  SUTR:'SUTR', SUTM:'SUTM', SKTM:'SKTM', 'SLTM INDOOR':'SLTM INDOOR', LBS:'LBS', TP:'TP', CB:'CB',
  'VT METERING':'VT metering', PMCB:'PMCB', CANTOL:'Gardu Cantol', PORTAL:'Gardu Portal',
  TEMBOK:'Gardu Tembok', 'BOX APP 3 FASA':'BOX APP 3 FASA',
} as const;
const garduCapacities = {
  'Gardu Cantol':[[50,'TRAFO 50'],[100,'TRAFO 100'],[160,'TRAFO 160']],
  'Gardu Portal':[[250,'TRAFO 250'],[400,'TRAFO 400 OD'],[400,'TRAFO 400 ID']],
  'Gardu Tembok':[[630,'TRAFO 630']],
} as const;
const headerList = (headers: ImportHeader[]) => {
  const columns = new Map<string,string>();
  for(const {label,column} of headers) {
    const name=normalizeHeader(label);
    columns.set(name,columns.has(name)?'':column);
  }
  return columns;
};

export function ciriInput(headers: ImportHeader[]) {
  const columns=headerList(headers);
  const startDate=columns.get('TANGGAL AWAL')||columns.get('TANGGAL');
  const makerName=columns.get('TL TEKNIK'),party1Name=columns.get('MANAJER ULP'),party2Name=columns.get('ASMAN JARINGAN');
  if(!startDate||!makerName||!party1Name||!party2Name||!['NO','NO WO','ULP','VENDOR','SUTR','SUTM'].every(label=>columns.get(label)))return;
  return {columns,mapping:{startDate,makerName,party1Name,party2Name} satisfies ImportMapping};
}

const matchHeaders=['NO WO','ULP','NO SPK HANYA ANGKA','NAMA PELANGGAN DARI RAB','PEKERJAAN'];
const matchKey=(values:unknown[])=>JSON.stringify(values.map(value=>text(value).normalize('NFKC').replace(/\s+/g,' ').toUpperCase()));
type Detail = {sheet:XLSX.WorkSheet; columns:Map<string,string>; rows:Map<string,number>; duplicates:Set<string>};

export function ciriDetails(book: XLSX.WorkBook, sourceSheet: string): Detail | undefined {
  const candidates:Detail[]=[];
  for(const [index,name] of book.SheetNames.entries()) {
    if(name===sourceSheet||!book.Workbook?.Sheets?.[index]?.Hidden)continue;
    const sheet=book.Sheets[name],range=XLSX.utils.decode_range(sheet['!ref']||'A1');
    if(range.e.c>200)continue;
    for(let row=range.s.r+1;row<=Math.min(range.e.r+1,30);row++) {
      const headers=Array.from({length:range.e.c+1},(_,i)=>{const column=XLSX.utils.encode_col(i);return {column,label:text(sheet[column+row]?.v)};});
      const columns=headerList(headers);
      if(![...matchHeaders,'TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250'].every(label=>columns.get(label)))continue;
      const rows=new Map<string,number>(),duplicates=new Set<string>();
      for(let r=row+1;r<=range.e.r+1;r++) {
        const values=matchHeaders.map(label=>sheet[columns.get(label)!+r]?.v);
        if(!text(values[0])||!text(values[1]))continue;
        const key=matchKey(values);
        if(rows.has(key))duplicates.add(key);
        rows.set(key,r);
      }
      candidates.push({sheet,columns,rows,duplicates});
      break;
    }
  }
  return candidates.length===1?candidates[0]:undefined;
}

function sourceQuantity(cell: XLSX.CellObject | undefined) {
  if(!cell||cell.t==='e')return null;
  return text(cell.v)==='-'?0:numberValue(cell.v);
}

export function ciriVolumeSources(sheet:XLSX.WorkSheet,row:number,columns:ReadonlyMap<string,string>,assets:Work['assets']):VolumeSources {
  const result:VolumeSources={};
  for(const [label,type] of Object.entries(assetColumns)){
    const column=columns.get(label),unit=assets.find(asset=>asset.type===type)?.unit;
    if(!column||!unit)continue;
    const source=workbookVolume(sheet[column+row],unit);
    if(source)result[type]=source;
  }
  return result;
}

export function applyCiriWorkbook(work:Work, sheet:XLSX.WorkSheet, input:NonNullable<ReturnType<typeof ciriInput>>, mapping:ImportMapping, detail?:Detail) {
  const {raw,sourceRow:row,sourceSheet}=work;
  const source=(column:string|undefined)=>({kind:'excel' as const,label:`Excel: ${sourceSheet}, ${column?column+row:'baris '+row}`});
  work.sourceFormat=CIRI_FIX;
  work.volumeSources=ciriVolumeSources(sheet,row,input.columns,work.assets);
  const date=text(raw.startDate),number=ciriNumber(raw);
  if(date)applySupplement(work,{datePT:date,dateSTOP:date},source(mapping.startDate));
  if(number)applySupplement(work,{numberPT:number,numberSTOP:number},{kind:'excel',label:`Excel: ${sourceSheet}, NO, ULP dan tanggal baris ${row}`});
  if(text(raw.spkPartial))applySupplement(work,{spkFull:text(raw.spkPartial)},source(mapping.spkPartial));
  applySupplement(work,ciriSignerTitles(raw.ulp),{kind:'default',label:'Jabatan pada formulir CIRI FIX'});

  for(const [label,type] of Object.entries(assetColumns)) {
    const column=input.columns.get(label),asset=work.assets.find(a=>a.type===type)!;
    const quantity=column?sourceQuantity(sheet[column+row]):type==='SLTM INDOOR'?0:null;
    if(quantity===null||quantity<0||(asset.unit!=='KMS'&&!Number.isInteger(quantity)))continue;
    asset.quantity=quantity;
    asset.state=quantity>0?'present':'na';
  }

  const detailKey=ciriDetailKey(raw), detailRow=detail&&!detail.duplicates.has(detailKey)?detail.rows.get(detailKey):undefined;
  const warnings:string[]=[];
  for(const asset of work.assets) {
    if(asset.state!=='present'||!Object.hasOwn(garduCapacities,asset.type))continue;
    if(detail&&detailRow!==undefined) {
      const quantities=new Map<number,number>();
      for(const [capacity,label] of garduCapacities[asset.type as keyof typeof garduCapacities]) {
        const col=detail.columns.get(label),quantity=col?sourceQuantity(detail.sheet[col+detailRow]):null;
        if(quantity!==null&&Number.isInteger(quantity)&&quantity>0)quantities.set(capacity,(quantities.get(capacity)??0)+quantity);
      }
      if(quantities.size&&[...quantities.values()].reduce((sum,n)=>sum+n,0)===asset.quantity) {
        asset.transformers=[...quantities].map(([capacity,quantity])=>({capacity,quantity}));
      }
    }
    if(!asset.transformers)warnings.push(`Baris ${row} (${asset.type}): kapasitas trafo dari sheet detail belum dapat dipastikan. Periksa rincian aktiva.`);
  }
  return warnings;
}

function ciriDetailKey(raw: RawWork) {
  return matchKey([raw.wo,raw.ulp,raw.spkPartial,raw.customer,raw.description]);
}
