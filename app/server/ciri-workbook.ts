import * as XLSX from 'xlsx';
import {CIRI_FIX, ciriNumber, ciriSignerTitles} from '../shared/ciri-fix.ts';
import {numberValue,text,type Asset,type GarduImport,type RawWork,type Work,type VolumeSources} from '../shared/domain.ts';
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
type GarduType=keyof typeof garduCapacities;
type Transformers=NonNullable<Asset['transformers']>;
const transformerColumns=Object.values(garduCapacities).flat();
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
type Detail = {name:string;sheet:XLSX.WorkSheet; columns:Map<string,string>; rows:Map<string,number>; duplicates:Set<string>};

export function ciriDetails(book: XLSX.WorkBook, sourceSheet: string): Detail | undefined {
  const candidates:Detail[]=[];
  for(const name of book.SheetNames) {
    if(name===sourceSheet)continue;
    const sheet=book.Sheets[name],range=XLSX.utils.decode_range(sheet['!ref']||'A1');
    if(range.e.c>200)continue;
    for(let row=range.s.r+1;row<=Math.min(range.e.r+1,30);row++) {
      const headers=Array.from({length:range.e.c+1},(_,i)=>{const column=XLSX.utils.encode_col(i);return {column,label:text(sheet[column+row]?.v)};});
      const columns=headerList(headers);
      if(ciriInput(headers)||!matchHeaders.every(label=>columns.get(label))||!transformerColumns.some(([,label])=>columns.get(label)))continue;
      const rows=new Map<string,number>(),duplicates=new Set<string>();
      for(let r=row+1;r<=range.e.r+1;r++) {
        const values=matchHeaders.map(label=>sheet[columns.get(label)!+r]?.v);
        if(!text(values[0])||!text(values[1]))continue;
        const key=matchKey(values);
        if(rows.has(key))duplicates.add(key);
        rows.set(key,r);
      }
      candidates.push({name,sheet,columns,rows,duplicates});
      break;
    }
  }
  return candidates.length===1?candidates[0]:undefined;
}

function sourceQuantity(cell: XLSX.CellObject | undefined) {
  if(!cell||cell.t==='e')return null;
  return text(cell.v)==='-'?0:numberValue(cell.v);
}

type SourceDetail={label:string;value:string};
type TransformerRow={quantities:Map<string,number>;details:SourceDetail[];invalid:boolean};
type GarduRow={type:GarduType;quantity:number|null;detail:SourceDetail};
type GarduAllocation=Partial<Record<GarduType,Transformers>>;

function readTransformers(sheet:XLSX.WorkSheet,columns:ReadonlyMap<string,string>,row:number,name:string):TransformerRow {
  const result:TransformerRow={quantities:new Map(),details:[],invalid:false};
  for(const [,label] of transformerColumns){
    const column=columns.get(label);
    if(column===undefined)continue;
    if(!column){result.invalid=true;result.details.push({label:`${label} · ${name}`,value:'Judul kolom berulang'});continue;}
    const address=column+row,cell=sheet[address];
    if(!cell||(!text(cell.v)&&!cell.f))continue;
    const quantity=sourceQuantity(cell);
    if(quantity===null||quantity<0||!Number.isInteger(quantity)){
      result.invalid=true;
      result.details.push({label:`${label} · ${name}!${address}`,value:text(cell.w??cell.v)||'Nilai rumus belum tersedia'});
    }else if(quantity>0){
      result.quantities.set(label,quantity);
      result.details.push({label:`${label} · ${name}!${address}`,value:`${quantity} unit`});
    }
  }
  return result;
}

function groupTransformers(quantities:ReadonlyMap<string,number>,fields:readonly (readonly [number,string])[]):Transformers {
  const byCapacity=new Map<number,number>();
  for(const [capacity,label] of fields){
    const quantity=quantities.get(label);
    if(quantity)byCapacity.set(capacity,(byCapacity.get(capacity)??0)+quantity);
  }
  return [...byCapacity].map(([capacity,quantity])=>({quantity,capacity}));
}
const totalTransformers=(values:Transformers)=>values.reduce((total,item)=>total+item.quantity,0);

export function resolveCiriGardu(work:Pick<Work,'sourceRaw'|'raw'|'sourceRow'|'sourceSheet'>,sheet:XLSX.WorkSheet,columns:ReadonlyMap<string,string>,detail?:Detail):{metadata:GarduImport;assignments:GarduAllocation;previous:GarduAllocation;gardu:GarduRow[];details:SourceDetail[]} {
  const row=work.sourceRow;
  const sourceGardu=Object.entries(assetColumns).flatMap(([label,type])=>{
    if(!Object.hasOwn(garduCapacities,type))return [];
    const column=columns.get(label),address=column&&column+row;
    const cell=address?sheet[address]:undefined,quantity=sourceQuantity(cell);
    return [{type:type as GarduType,quantity,detail:{label:`${type}${address?` · ${work.sourceSheet}!${address}`:''}`,value:quantity===null?text(cell?.w??cell?.v)||'Kosong':`${quantity} SET`}}];
  });
  const gardu=sourceGardu.filter(({quantity})=>quantity!==null&&Number.isInteger(quantity)&&quantity>0);
  const expected=gardu.reduce((total,item)=>total+item.quantity!,0);
  const primary=readTransformers(sheet,columns,row,work.sourceSheet);
  const key=ciriDetailKey(work.sourceRaw??work.raw);
  const detailRow=detail&&!detail.duplicates.has(key)?detail.rows.get(key):undefined;
  const secondary=detail&&detailRow!==undefined?readTransformers(detail.sheet,detail.columns,detailRow,detail.name):undefined;
  const previous:GarduAllocation={};
  if(secondary)for(const item of gardu){
    const values=groupTransformers(secondary.quantities,garduCapacities[item.type]);
    if(values.length&&totalTransformers(values)===item.quantity)previous[item.type]=values;
  }
  const details=[...(gardu.length?gardu:sourceGardu).map(item=>item.detail),...primary.details,...(secondary?.details??[])];
  const result={previous,gardu,details};
  const uncertain=(reason:string)=>({...result,assignments:{},metadata:{issue:{message:reason,details}}});
  const allocate=(quantities:ReadonlyMap<string,number>):GarduAllocation|undefined=>{
    if(!expected||totalTransformers(groupTransformers(quantities,transformerColumns))!==expected)return;
    const assigned:GarduAllocation={};
    for(const item of gardu){
      const values=groupTransformers(quantities,gardu.length===1?transformerColumns:garduCapacities[item.type]);
      if(totalTransformers(values)!==item.quantity)return;
      assigned[item.type]=values;
    }
    return assigned;
  };
  const complete=(assignments:GarduAllocation,source:NonNullable<GarduImport['source']>,quantities:ReadonlyMap<string,number>)=>({...result,assignments,metadata:{source,transformers:groupTransformers(quantities,transformerColumns)}});

  if(!expected&&!primary.quantities.size&&!secondary?.quantities.size)return {...result,assignments:{},metadata:{}};
  if(!expected)return uncertain('Jumlah trafo tercatat, tetapi jenis gardu yang terkait belum dapat dipastikan.');
  if(primary.invalid)return uncertain('Ada jumlah trafo di baris utama yang perlu diperiksa.');
  const fromMain=allocate(primary.quantities);
  if(fromMain)return complete(fromMain,'main',primary.quantities);
  const mainTotal=totalTransformers(groupTransformers(primary.quantities,transformerColumns));
  if(mainTotal>expected)return uncertain(`Baris utama memuat ${expected} SET gardu dan ${mainTotal} unit trafo. Periksa kecocokan jumlahnya.`);
  if(mainTotal===expected)return uncertain('Kapasitas trafo tersedia, tetapi pembagiannya untuk beberapa jenis gardu belum dapat dipastikan.');
  if(detail?.duplicates.has(key))return uncertain('Rincian trafo dari baris utama belum lengkap dan terdapat lebih dari satu baris yang cocok di sheet detail.');
  if(secondary?.invalid)return uncertain('Rincian trafo dari baris utama belum lengkap dan ada jumlah yang perlu diperiksa di sheet detail.');

  const combined=new Map(primary.quantities);
  for(const [label,quantity] of secondary?.quantities??[]){
    const mainQuantity=combined.get(label)??0;
    if(mainQuantity>quantity)return uncertain(`Jumlah ${label} di baris utama dan sheet detail perlu dicocokkan.`);
    combined.set(label,quantity);
  }
  const fromDetail=allocate(combined);
  if(fromDetail)return complete(fromDetail,mainTotal>0?'combined':'detail',combined);
  const total=totalTransformers(groupTransformers(combined,transformerColumns));
  return uncertain(total===expected
    ? 'Kapasitas dari kedua sheet tersedia, tetapi pembagiannya untuk beberapa jenis gardu belum dapat dipastikan.'
    : `Kapasitas trafo belum lengkap. Tercatat ${expected} SET gardu dan ${total} unit trafo pada sumber yang dapat dicocokkan.`);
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

  const allocation=resolveCiriGardu(work,sheet,input.columns,detail);
  work.garduImport=allocation.metadata;
  for(const asset of work.assets) {
    const transformers=allocation.assignments[asset.type as GarduType];
    if(asset.state==='present'&&transformers)asset.transformers=transformers;
  }
  return allocation.metadata.issue?[`Baris ${row}: ${allocation.metadata.issue.message} Periksa rincian aktiva.`]:[];
}

function ciriDetailKey(raw: RawWork) {
  return matchKey([raw.wo,raw.ulp,raw.spkPartial,raw.customer,raw.description]);
}
