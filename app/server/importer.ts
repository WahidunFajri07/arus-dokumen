import * as XLSX from 'xlsx';
import {readFileSync} from 'node:fs';
import type { RawWork, User, Work, Supplement, SupplementSource } from '../shared/domain.ts';
import {IMPORT_FIELDS,SUPPLEMENT_FIELDS,suggestMapping,mappingProblems,headerMatches} from '../shared/import-mapping.ts';
import type {ImportMapping} from '../shared/import-mapping.ts';
import { SOURCE_FIELDS, emptyAssets, emptySupplement, text, canAccess } from '../shared/domain.ts';
import { db, id, now, hash, saveWork, transaction, audit, templateOptions } from './store.ts';
import { companionSummary, completeFromCompanions } from './companions.ts';
import {saveImportProfile} from './import-profiles.ts';
import {initialSupplementSources,applySupplement} from '../shared/supplement-source.ts';
import {applyCiriWorkbook,ciriDetails,ciriInput} from './ciri-workbook.ts';
import {CIRI_FIX,ciriImportMapping,isCiriTemplate} from '../shared/ciri-fix.ts';
import {mappedVolumeSources} from './workbook-volumes.ts';

export function readBook(buffer: Buffer,cellStyles=false) {
  if (buffer.length > 20 * 1024 * 1024) throw new Error('Ukuran file melebihi 20 MB.');
  const zip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const ole = buffer.subarray(0,8).equals(Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]));
  if (!zip && !ole) throw new Error('Konten file bukan workbook XLS/XLSX.');
  // Bound ZIP uncompressed total before handing the workbook to the parser.
  if (zip) {
    let total = 0, entries=0;
    for (let i=0;i<buffer.length-46;i++) if (buffer.readUInt32LE(i)===0x02014b50) { total+=buffer.readUInt32LE(i+24); entries++; }
    if (total>100*1024*1024 || entries>10000) throw new Error('Ekstraksi workbook melebihi batas aman 100 MB / 10.000 bagian.');
  }
  return XLSX.read(buffer,{type:'buffer',cellDates:false,cellFormula:true,cellText:true,sheetRows:10002,bookVBA:false,cellStyles});
}

export function readStoredWorkbook(sourceHash:string) {
  const uploads=db.prepare('SELECT path FROM uploads WHERE hash=? ORDER BY created DESC').all(sourceHash) as {path:string}[];
  for(const upload of uploads){
    try {
      const bytes=readFileSync(upload.path);
      if(hash(bytes)===sourceHash)return readBook(bytes);
    }catch{/* Retention may have removed an earlier copy. */}
  }
}
function cellValue(cell: XLSX.CellObject | undefined, field?: string, date1904=false): string | number | null {
  if (!cell) return null;
  if (cell.t === 'e') return String(cell.w || '#ERROR!');
  if (cell.f && (cell.v===undefined || cell.v===null)) return '#FORMULA!';
  if (field==='startDate'||field==='endDate'||field==='datePT'||field==='dateSTOP') {
    if (typeof cell.v==='number') {
      const d=XLSX.SSF.parse_date_code(cell.v,{date1904});
      return d ? `${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}` : '#ERROR!';
    }
    const v=text(cell.v);
    const m=v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` : v;
  }
  if (field==='wo'||field==='spkPartial') return typeof cell.v === 'string' ? cell.v.trim() : cell.w && /^0\d+$/.test(cell.w) ? cell.w : text(cell.v);
  return typeof cell.v==='number' ? cell.v : text(cell.v);
}
export function inspectSheet(book: XLSX.WorkBook, name: string, explicitHeader?:number) {
  const sheet=book.Sheets[name];
  if (!sheet) throw new Error('Sheet tidak ditemukan.');
  const range=XLSX.utils.decode_range(sheet['!ref']||'A1');
  if (range.e.c>200) throw new Error('Sheet melebihi batas 201 kolom.');
  const score=(r:number)=>Array.from({length:range.e.c+1},(_,c)=>text(sheet[XLSX.utils.encode_cell({r,c})]?.v)).filter(v=>IMPORT_FIELDS.some(([field])=>headerMatches(field,v))).length;
  let headerRow=0;
  for(let r=0;r<Math.min(30,range.e.r+1);r++) if(score(r)>score(headerRow)) headerRow=r;
  if(explicitHeader!==undefined){if(!Number.isInteger(explicitHeader)||explicitHeader<1||explicitHeader>Math.min(range.e.r+1,10002))throw new Error('Baris header tidak valid.');headerRow=explicitHeader-1;}
  const headers=Array.from({length:range.e.c+1},(_,c)=> {
    let v=text(sheet[XLSX.utils.encode_cell({r:headerRow,c})]?.v);
    if(!v) for(const merge of sheet['!merges']??[]) if(merge.s.c<=c&&merge.e.c>=c&&merge.s.r<=headerRow&&merge.e.r>=headerRow) v=text(sheet[XLSX.utils.encode_cell(merge.s)]?.v);
    return {column:XLSX.utils.encode_col(c),label:v || `Kolom ${XLSX.utils.encode_col(c)}`};
  });
  const {mapping:suggested,ambiguous}=suggestMapping(headers);
  const ciri=ciriInput(headers);
  const mapping=ciri?ciriImportMapping({...suggested,...ciri.mapping,...(ambiguous.startDate?{startDate:undefined}:{})}):suggested;
  const preview=[];
  for(let r=headerRow+1;r<=Math.min(range.e.r,headerRow+6);r++) preview.push({row:r+1,values:headers.map(h=>cellValue(sheet[h.column+(r+1)],headerMatches('startDate',h.label)?'startDate':undefined,!!book.Workbook?.WBProps?.date1904))});
  return {name,headerRow:headerRow+1,headers,mapping,ambiguous,preview,maxRow:Math.min(range.e.r+1,10002),sourceFormat:ciri?CIRI_FIX:undefined};
}
export function inspectBook(buffer: Buffer) {
  const book=readBook(buffer);
  const sheets=book.SheetNames.map((name,index)=>({hidden:!!book.Workbook?.Sheets?.[index]?.Hidden,...inspectSheet(book,name)}));
  return {sheets,companions:companionSummary(book),suggestedSheet:sheets.find(s=>!s.hidden&&s.sourceFormat===CIRI_FIX)?.name || sheets.find(s=>!s.hidden&&s.name==='Sheet1 (2)')?.name || sheets.find(s=>!s.hidden)?.name || sheets[0]?.name};
}
export function parseWorks(buffer: Buffer, sheetName: string, mapping: ImportMapping, headerRow: number) {
  const book=readBook(buffer);
  return parseWorkRows(book,sheetName,mapping,headerRow,inspectSheet(book,sheetName,headerRow).headers);
}
function parseWorkRows(book:XLSX.WorkBook, sheetName:string, mapping:ImportMapping, headerRow:number, headers:ReturnType<typeof inspectSheet>['headers']) {
  const sheet=book.Sheets[sheetName];
  if(!sheet) throw new Error('Sheet tidak ditemukan.');
  const problems=mappingProblems(mapping,headers);
  if(problems.length)throw new Error(problems.join(' '));
  for(const col of Object.values(mapping)) if(col&&!/^[A-Z]{1,3}$/.test(col)) throw new Error('Kolom pemetaan tidak valid.');
  const end=XLSX.utils.decode_range(sheet['!ref']||'A1').e.r+1;
  if(!Number.isInteger(headerRow)||headerRow<1||headerRow>end) throw new Error('Baris header tidak valid.');
  const parsed: {row:number;raw:RawWork;supplement:Partial<Supplement>}[]=[], ambiguous:number[]=[];
  let excluded=headerRow;
  for(let row=headerRow+1;row<=Math.min(end,10002);row++) {
    const raw=Object.fromEntries(SOURCE_FIELDS.map(([field])=>[field,cellValue(sheet[(mapping[field]??'ZZZ')+row],field,!!book.Workbook?.WBProps?.date1904)])) as RawWork;
    const populated=Object.values(raw).some(v=>v!==null&&v!=='');
    const labels=[raw.sequence,raw.ulp,raw.customer].map(v=>text(v).toUpperCase());
    if(!populated||labels.some(v=>/^(JUMLAH|TOTAL|SUBTOTAL|GRAND TOTAL)$/.test(v))||text(raw.wo).toUpperCase()==='NO WO') {excluded++;continue;}
    if(!text(raw.wo)&&!text(raw.customer)&&!text(raw.vendor)) {excluded++;continue;}
    if(!text(raw.wo)||!text(raw.ulp)) ambiguous.push(row);
    const supplement:Partial<Supplement>={};
    for(const [field] of SUPPLEMENT_FIELDS)if(mapping[field]){const value=text(cellValue(sheet[mapping[field]!+row],field,!!book.Workbook?.WBProps?.date1904));if(value.length>800)throw new Error(`Isian ${field} baris ${row} melebihi 800 karakter.`);if(value)supplement[field]=value;}
    parsed.push({row,raw,supplement});
  }
  if(parsed.length>1000) throw new Error('Lebih dari 1.000 kandidat. Pisahkan workbook menjadi beberapa batch.');
  if(!parsed.length) throw new Error('Tidak ada baris pekerjaan yang dikenali. Periksa sheet, header, dan pemetaan.');
  return {parsed,excluded,ambiguous};
}
export function commitImport(user: User, buffer: Buffer, name: string, sheet: string, mapping: ImportMapping, headerRow: number, includeCompanions=false, profileName?:string) {
  const book=readBook(buffer),inspection=inspectSheet(book,sheet,headerRow),ciri=ciriInput(inspection.headers);
  if(ciri)mapping=ciriImportMapping(mapping);
  if(ciri&&!mapping.sequence)throw new Error('Petakan kolom NO untuk CIRI FIX.');
  const {parsed,excluded,ambiguous}=parseWorkRows(book,sheet,mapping,headerRow,inspection.headers);
  if(parsed.some(r=>!canAccess(user,r.raw.ulp))) throw new Error('Workbook memuat ULP di luar akses akun. Minta Admin menyesuaikan akses.');
  const sourceHash=hash(buffer), batchId=id();
  const repeated=!!db.prepare('SELECT id FROM batches WHERE hash=? AND sheet=?').get(sourceHash,sheet);
  const details=ciri?ciriDetails(book,sheet):undefined;
  const dateColumns=mapping.startDate?[mapping.startDate]:mapping.datePT||mapping.dateSTOP?[]:inspection.ambiguous.startDate??[];
  const selection:Work['templateSelection']=ciri?Object.fromEntries(templateOptions().filter(t=>isCiriTemplate(t)&&t.active&&!t.deleted).map(t=>[t.kind,t.id])):undefined;
  let completed=0;const warnings:string[]=[];
  transaction(()=> {
    if(profileName)saveImportProfile(user.id,profileName,inspection.headers,mapping);
    db.prepare('INSERT INTO batches VALUES(?,?,?,?,?,?,?,?)').run(batchId,name,sheet,sourceHash,user.id,now(),JSON.stringify(mapping),excluded);
    for(const {row,raw,supplement} of parsed) {
      const work:Work={id:id(),batchId,sourceRow:row,sourceSheet:sheet,sourceHash,raw,sourceRaw:structuredClone(raw),supplement:emptySupplement(),supplementSources:initialSupplementSources(),assets:emptyAssets(raw),assetsConfirmed:false,reviews:{},revision:1,submitted:false,approval:null};
      if(dateColumns.length)work.letterDateSources=dateColumns.map((column):SupplementSource=>({
        value:text(cellValue(book.Sheets[sheet][column+row],'startDate',!!book.Workbook?.WBProps?.date1904)),
        kind:'excel',label:`Excel: ${sheet}, ${column}${row}`,
      }));
      if(!ciri)work.volumeSources=mappedVolumeSources(book.Sheets[sheet],row,mapping);
      for(const [field,value] of Object.entries(supplement))applySupplement(work,{[field]:value},{kind:'excel',label:`Excel: ${sheet}, ${mapping[field as keyof ImportMapping]}${row}`});
      if(ciri){work.templateSelection=selection;warnings.push(...applyCiriWorkbook(work,book.Sheets[sheet],ciri,mapping,details));}
      if(includeCompanions){const result=completeFromCompanions(work,book,parsed.filter(r=>text(r.raw.wo)===text(raw.wo)).length===1);if(result.filled||result.assetChanges)completed++;warnings.push(...result.warnings);saveWork(result.work);}else saveWork(work);
    }
    audit(user.id,'import.created',batchId,{name,sheet,candidates:parsed.length,excluded,repeated,ambiguous,includeCompanions,completed,warnings});
  });
  return {id:batchId,count:parsed.length,excluded,repeated,ambiguous,completed,warnings,sourceFormat:ciri?CIRI_FIX:undefined};
}
