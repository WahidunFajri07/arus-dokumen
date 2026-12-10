import { ZipArchive } from 'archiver';
import {utils} from 'xlsx';
import {formatVolume,kinds,type Kind,type Mode} from '../shared/domain.ts';
import {TEMPLATE_ASSETS,type TemplateCell,type TemplateRow} from '../shared/templates.ts';
import {fillMergeText,mergeValues} from './merge-values.ts';
import type {DocumentSnapshot} from './pdf.ts';
import {editableTemplate} from './template-editor.ts';
import {formatAssetVolume,usesThreeDecimalVolume} from '../shared/volume-display.ts';
import {stopPartyClauseRuns} from './stop-party-clause.ts';

const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg='http://schemas.openxmlformats.org/package/2006';
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const columns=60;
const sheetNames={pt:'BA PT',stop:'BA STOP'};
const xmlText=(value:string)=>value.replace(/_x[\da-f]{4}_/gi,token=>'_x005F_'+token.slice(1))
 .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#13;');

function workbookStyles() {
 const fonts=['<font><sz val="10"/><name val="Arial"/></font>'];
 const formats=['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
 return {
  cell(cell:TemplateCell,fontFamily:string,numeric:boolean,threeDecimals=false) {
   const font=`<font>${cell.bold?'<b/>':''}${cell.italic?'<i/>':''}${cell.underline?'<u/>':''}<sz val="${cell.size??10}"/><name val="${fontFamily}"/></font>`;
   if(!fonts.includes(font))fonts.push(font);
   const align=numeric?'right':cell.align??'left';
   const format=`<xf numFmtId="${threeDecimals?164:0}" fontId="${fonts.indexOf(font)}" fillId="0" borderId="0" xfId="0" ${threeDecimals?'applyNumberFormat="1" ':''}applyFont="1" applyAlignment="1"><alignment horizontal="${align}" vertical="top" wrapText="1"/></xf>`;
   if(!formats.includes(format))formats.push(format);
   return formats.indexOf(format);
  },
  xml() {
   return `<styleSheet xmlns="${main}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts>
    <fonts count="${fonts.length}">${fonts.join('')}</fonts>
    <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
    <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
   </styleSheet>`;
  }
 };
}

function worksheet(snapshot:DocumentSnapshot,kind:Kind,styles:ReturnType<typeof workbookStyles>) {
 const template=snapshot.templates.find(t=>t.kind===kind)!;
 const layout=template.layout??editableTemplate(template).layout!;
 const values=mergeValues(snapshot,kind);
 const font=layout.fontFamily==='sans'?'Arial':'Times New Roman';
 const present=snapshot.work.assets.filter(a=>a.state==='present');
 const quantities=new Map<string,{value:number;threeDecimals:boolean}>();
 for(const [key,type] of TEMPLATE_ASSETS) {
  const asset=present.find(asset=>asset.type===type);
  if(asset?.quantity!=null&&values['volume_'+key]===formatAssetVolume(snapshot.work,asset,snapshot.volumeFormat))quantities.set('volume_'+key,{value:asset.quantity,threeDecimals:usesThreeDecimalVolume(asset.unit,snapshot.volumeFormat)});
 }
 const rows=layout.rows.flatMap<TemplateRow>(row=>{
  if(row.cells.length!==1)return [row];
  if(row.cells[0].text==='{{aktiva_lainnya}}'&&!values.aktiva_lainnya)return [];
  if(template.layout||row.cells[0].text!=='{{aktiva}}'||!present.length)return [row];
  return present.map((asset,index)=>{
   const quantityKey='asset_quantity_'+index;
   const capacity=asset.transformers?.map(t=>`${t.quantity} x ${formatVolume(t.capacity)} kVA`).join('; ');
   if(asset.quantity!==null)quantities.set(quantityKey,{value:asset.quantity,threeDecimals:usesThreeDecimalVolume(asset.unit,snapshot.volumeFormat)});
   values[quantityKey]=formatAssetVolume(snapshot.work,asset,snapshot.volumeFormat);
   return {height:15,cells:[
    {id:'asset-name',text:asset.type,x:0,width:.27},
    {id:'asset-volume',text:`{{${quantityKey}}}`,x:.27,width:.10},
    {id:'asset-unit',text:asset.unit,x:.39,width:.10},
    {id:'asset-detail',text:[capacity,asset.detail].filter(Boolean).join(' / '),x:.5,width:.5}
   ]};
  });
 });
 const merges:string[]=[];
 const sheetRows=rows.map((row,r)=>{
  const cells=[...row.cells].sort((a,b)=>a.x-b.x);
  // Reserve a column for each cell so adjacent template blocks cannot overlap.
  const starts:number[]=[];
  for(const [i,cell] of cells.entries())starts.push(Math.min(columns-cells.length+i,Math.max((starts[i-1]??-1)+1,Math.round(cell.x*columns))));
  let height=row.height;
  const rowCells=cells.map((cell,i)=>{
   const start=starts[i];
   const end=Math.min((starts[i+1]??columns)-1,Math.max(start,Math.round((cell.x+cell.width)*columns)-1));
   const address=utils.encode_cell({r,c:start});
   if(end>start)merges.push(address+':'+utils.encode_cell({r,c:end}));
   const field=cell.text.trim().match(/^\{\{\s*([^{}]+?)\s*\}\}$/)?.[1];
   const quantity=field===undefined?undefined:quantities.get(field);
   const value=quantity&&!quantity.threeDecimals?String(quantity.value):fillMergeText(cell.text,values);
   const size=cell.size??10;
   const characters=Math.max(1,Math.floor(((end-start+1)*10.9-3)/(size*.66)));
   const lines=value.split('\n').reduce((count,line)=>count+Math.max(1,Math.ceil(line.length/characters)),0);
   height=Math.max(height,lines*(size+3)+2);
   const style=styles.cell(cell,font,quantity!==undefined,quantity?.threeDecimals);
   if(quantity!==undefined)return `<c r="${address}" s="${style}"><v>${quantity.value}</v></c>`;
   const runs=kind==='stop'?stopPartyClauseRuns(value):undefined;
   const textNode=(text:string)=>`<t xml:space="preserve">${xmlText(text)}</t>`;
   const content=runs?runs.map(({text,emphasized})=>
    `<r><rPr><rFont val="${font}"/>${emphasized||cell.bold?'<b/>':''}${emphasized||cell.italic?'<i/>':''}${cell.underline?'<u/>':''}<sz val="${size}"/></rPr>${textNode(text)}</r>`
   ).join(''):textNode(value);
   return `<c r="${address}" s="${style}" t="inlineStr"><is>${content}</is></c>`;
  });
  return `<row r="${r+1}" ht="${Math.min(409,Math.max(1,height))}" customHeight="1">${rowCells.join('')}</row>`;
 });
 const lastColumn=utils.encode_col(columns-1),area=`$A$1:$${lastColumn}$${rows.length}`;
 const merged=merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`:'';
 const xml=`<worksheet xmlns="${main}">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <dimension ref="A1:${lastColumn}${rows.length}"/>
  <sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  <cols><col min="1" max="${columns}" width="1.55" customWidth="1"/></cols>
  <sheetData>${sheetRows.join('')}</sheetData>${merged}
  <pageMargins left="0.35" right="0.35" top="0.35" bottom="0.35" header="0" footer="0"/>
  <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>
 </worksheet>`;
 return {name:sheetNames[kind],area,xml};
}

export async function renderExcel(snapshot:DocumentSnapshot,mode:Mode):Promise<Buffer> {
 const styles=workbookStyles();
 const sheets=kinds(mode).map(kind=>worksheet(snapshot,kind,styles));
 const zip=new ZipArchive({zlib:{level:4}});
 const chunks:Buffer[]=[];
 const output=new Promise<Buffer>((resolve,reject)=>{
  zip.on('data',chunk=>chunks.push(chunk));
  zip.once('end',()=>resolve(Buffer.concat(chunks)));
  zip.once('error',reject);
 });
 const add=(name:string,xml:string)=>zip.append(declaration+xml,{name});
 const type=(name:string,subtype:string)=>`<Override PartName="/xl/${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${subtype}+xml"/>`;
 const rel=(i:number,target:string,kind:string)=>`<Relationship Id="rId${i}" Target="${target}" Type="${office}/${kind}"/>`;
 const sheetPath=(index:number)=>`worksheets/sheet${index+1}.xml`;
 add('[Content_Types].xml',`<Types xmlns="${pkg}/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${type('workbook.xml','sheet.main')}${type('styles.xml','styles')}
  ${sheets.map((_,i)=>type(sheetPath(i),'worksheet')).join('')}
 </Types>`);
 add('_rels/.rels',`<Relationships xmlns="${pkg}/relationships">${rel(1,'xl/workbook.xml','officeDocument')}</Relationships>`);
 add('xl/workbook.xml',`<workbook xmlns="${main}" xmlns:r="${office}">
  <bookViews><workbookView/></bookViews>
  <sheets>${sheets.map((sheet,i)=>`<sheet name="${sheet.name}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets>
  <definedNames>${sheets.map((sheet,i)=>`<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${sheet.name}'!${sheet.area}</definedName>`).join('')}</definedNames>
 </workbook>`);
 add('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${pkg}/relationships">
  ${sheets.map((_,i)=>rel(i+1,sheetPath(i),'worksheet')).join('')}${rel(sheets.length+1,'styles.xml','styles')}
 </Relationships>`);
 add('xl/styles.xml',styles.xml());
 for(const [i,sheet] of sheets.entries())add(`xl/${sheetPath(i)}`,sheet.xml);
 const [buffer]=await Promise.all([output,zip.finalize()]);
 return buffer;
}
