import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import type { Work, Profile, Template, Kind } from '../shared/domain.ts';
import { dateLabel, formatVolume, text, validDate } from '../shared/domain.ts';
import {printedTitleCell,templateProblems,type LetterLayout,type TemplateCell,type TemplateRow} from '../shared/templates.ts';
import {dateProse,fillMergeText,mergeValues,signerName} from './merge-values.ts';
import {assetConfirmationProblems,relevantAssetTypes} from '../shared/asset-scope.ts';
import {usesCiriSource} from '../shared/ciri-fix.ts';
import {unrepresentedAssets} from '../shared/template-fit.ts';
import {templateFields} from '../shared/document-fields.ts';
import {formatAssetVolume,type VolumeFormat} from '../shared/volume-display.ts';
import {stopPartyClauseRuns} from './stop-party-clause.ts';

export type DocumentSnapshot = { work: Work; profile: Profile; templates: Template[]; mode: string; volumeFormat?: VolumeFormat };
const SIGNATURE_LINE_WIDTH=96;
const SIGNATURE_EXTRA_SPACE=3;
const STOP_HEADING_GAP=12;
const LETTER_NUMBER=/\{\{\s*nomor_surat\s*\}\}/;

function compactEnergizationBody(rows:TemplateRow[]) {
  const number=rows.findIndex(row=>row.cells.some(cell=>LETTER_NUMBER.test(cell.text)));
  const closing=rows.findIndex((row,index)=>index>number&&row.cells.some(cell=>/^Demikian\b/i.test(cell.text.trim())));
  if(number<0||closing<0)return rows;
  return rows.flatMap((row,index)=>{
    if(index<=number||index>=closing||row.cells.length)return [row];
    return rows[index-1].cells.length?[{...row,height:Math.min(row.height,5)}]:[];
  });
}

function spaceStopHeading(layout:LetterLayout,rows:TemplateRow[]) {
  const heading=printedTitleCell(layout);
  if(!heading)return rows;
  const title=rows.findIndex(row=>row.cells.includes(heading));
  const number=rows.findIndex((row,index)=>index>title&&row.cells.some(cell=>LETTER_NUMBER.test(cell.text)));
  return rows.flatMap((row,index)=>{
    if(index!==title&&index!==number)return [row];
    let space=0;
    let previous=index-1;
    while(previous>=0&&rows[previous].cells.every(cell=>!cell.text.trim())){
      space+=rows[previous].height;
      previous--;
    }
    return previous>=0&&space<STOP_HEADING_GAP?[{height:STOP_HEADING_GAP-space,cells:[]},row]:[row];
  });
}

function signatureFields(rows:TemplateRow[],kind:Kind) {
  const fields=new Map<string,TemplateCell>();
  for(const {cells} of rows)for(const cell of cells){
    const firstLine=cell.text.split('\n',1)[0].trim().replace(/^\((.*)\)$/,'$1');
    const field=firstLine.match(/^\s*\{\{\s*(nama_pembuat|nama_pihak_pertama|nama_pihak_kedua)\s*\}\}\s*$/)?.[1];
    if(field&&(field==='nama_pembuat')===(kind==='pt'))fields.set(field,cell);
  }
  return new Map([...fields].map(([field,cell])=>[cell,field]));
}

function drawSignatureLine(doc:PDFKit.PDFDocument,x:number,y:number,width:number,align:TemplateCell['align']) {
  const remaining=width-SIGNATURE_LINE_WIDTH;
  const alignedLeft=x+(align==='right'?remaining:align==='center'?remaining/2:0);
  const maxLeft=doc.page.width-doc.page.margins.right-SIGNATURE_LINE_WIDTH;
  const left=Math.max(doc.page.margins.left,Math.min(alignedLeft,maxLeft));
  doc.save().lineWidth(0.85).moveTo(left,y).lineTo(left+SIGNATURE_LINE_WIDTH,y).stroke().restore();
}

function drawStopPartyClause(doc:PDFKit.PDFDocument,runs:NonNullable<ReturnType<typeof stopPartyClauseRuns>>,font:string,emphasisFont:string,x:number,y:number,options:PDFKit.Mixins.TextOptions) {
  for(const [index,run] of runs.entries()){
    const textOptions={...options,continued:index<runs.length-1};
    doc.font(run.emphasized?emphasisFont:font);
    if(index===0)doc.text(run.text,x,y,textOptions);
    else doc.text(run.text,textOptions);
  }
}

export async function renderPDF(snapshot: DocumentSnapshot, kind:Kind, final=false): Promise<Buffer> {
  const {work, profile,templates}=snapshot, s=work.supplement;
  const chosen=templates.find(t=>t.kind===kind);
  if(final&&(!work.assetsConfirmed||assetConfirmationProblems(work,usesCiriSource(work,kind,chosen)).length))throw new Error('V-15: Daftar aktiva relevan belum lengkap atau belum dikonfirmasi.');
  if(final&&unrepresentedAssets(work,chosen,kind).length)throw new Error('V-15: Template belum menampilkan seluruh aktiva terpasang.');
  const fallback=(v:unknown)=>text(v)||'[belum diisi]';
  const doc=new PDFDocument({size:'A4',margins:{top:38,bottom:38,left:45,right:45},bufferPages:true,info:{Title:kind==='pt'?'BA Pemasukan Tegangan':'BA STOP',Author:profile.company,Subject:`WO ${work.raw.wo} | ${work.id} | ${work.sourceSheet}:${work.sourceRow}`,Keywords:`template-v${chosen?.version??1}`}});
  const chunks:Buffer[]=[];
  const done=new Promise<Buffer>((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  const regular=process.env.ARUS_FONT_REGULAR || (existsSync('C:/Windows/Fonts/times.ttf')?'C:/Windows/Fonts/times.ttf':existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf')?'/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf':'Times-Roman');
  const bold=process.env.ARUS_FONT_BOLD || (existsSync('C:/Windows/Fonts/timesbd.ttf')?'C:/Windows/Fonts/timesbd.ttf':existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf')?'/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf':'Times-Bold');
  doc.registerFont('Body',regular).registerFont('Strong',bold);
  if(kind==='stop'){
    const boldItalic=existsSync('C:/Windows/Fonts/timesbi.ttf')?'C:/Windows/Fonts/timesbi.ttf':existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf')?'/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf':'Times-BoldItalic';
    doc.registerFont('StrongItalic',boldItalic);
  }
  const width=doc.page.width-90;
  const body=(v:string,options:Record<string,unknown>={})=> {doc.font('Body').fontSize(10).text(v,{width,lineGap:2,...options});};
  const gap=(points=8)=>{doc.y+=points;};
  const bodyGap=(points=8)=>gap(kind==='pt'?Math.min(points,5):points);
  const custom=chosen?.layout;
  if(custom){
    const sans=custom.fontFamily==='sans';
    if(sans){doc.registerFont('SourceBody',existsSync('C:/Windows/Fonts/arial.ttf')?'C:/Windows/Fonts/arial.ttf':'Helvetica');doc.registerFont('SourceStrong',existsSync('C:/Windows/Fonts/arialbd.ttf')?'C:/Windows/Fonts/arialbd.ttf':'Helvetica-Bold');doc.registerFont('SourceItalic',existsSync('C:/Windows/Fonts/ariali.ttf')?'C:/Windows/Fonts/ariali.ttf':'Helvetica-Oblique');doc.registerFont('SourceStrongItalic',existsSync('C:/Windows/Fonts/arialbi.ttf')?'C:/Windows/Fonts/arialbi.ttf':'Helvetica-BoldOblique');}
    const bodyFont=sans?'SourceBody':'Body',strongFont=sans?'SourceStrong':'Strong';
    const emphasisFont=sans?'SourceStrongItalic':'StrongItalic';
    const cellFont=(cell:TemplateCell)=>cell.italic&&sans?(cell.bold?'SourceStrongItalic':'SourceItalic'):cell.bold?strongFont:bodyFont;
    const problems=templateProblems(custom,kind);if(final&&problems.length){doc.end();await done;throw new Error(problems.join(' '));}
    const values=mergeValues(snapshot,kind);
    const visibleRows=custom.rows.filter(row=>!(row.cells.length===1&&row.cells[0].text==='{{aktiva_lainnya}}'&&!values.aktiva_lainnya));
    const nameFields=signatureFields(visibleRows,kind);
    let top=38;
    const rows=kind==='pt'?compactEnergizationBody(visibleRows):spaceStopHeading(custom,visibleRows);
    for(const row of rows){
      const content=[];
      for(let i=0;i<row.cells.length;i++){
        const cell=row.cells[i];
        let value=fillMergeText(cell.text,values),w=Math.max(12,cell.width*width-4),size=cell.size||10;
        doc.font(cellFont(cell)).fontSize(size);
        const numericVolume=/^\{\{\s*volume_\w+\s*\}\}$/.test(cell.text.trim())&&/^\d[\d.,]*(?:e[+-]?\d+)?$/i.test(value);
        if(snapshot.volumeFormat!=='legacy'&&numericVolume&&doc.widthOfString(value)>w){
          // Fit a long quantity with its adjacent unit in the same line when the form has room.
          const unit=row.cells[i+1];
          if(unit&&unit.x>cell.x&&/^(KMS|KM|M|SET|BUAH|BH|UNIT)$/i.test(unit.text.trim())){
            const available=(Math.min(unit.x+unit.width,row.cells[i+2]?.x??1)-cell.x)*width-4;
            const combined=`${value} ${unit.text.trim()}`;
            if(doc.widthOfString(combined)<=available){value=combined;w=available;i++;}
          }
          const required=doc.widthOfString(value);
          if(required>w){size=Math.max(6,size*(w-1)/required);doc.fontSize(size);}
        }
        const field=nameFields.get(cell);
        const options={width:w,lineGap:field?1+SIGNATURE_EXTRA_SPACE:1,align:cell.align||'left'};
        const clause=kind==='stop'?stopPartyClauseRuns(value):undefined;
        const height=(clause?doc.font(emphasisFont):doc).heightOfString(value,options)+3;
        let printed=value,lineOffset:number|undefined;
        if(field){
          const [nameLine,...rest]=cell.text.split('\n');
          const name=text(values[field])&&!/^_+$/.test(values[field])?fillMergeText(nameLine,values):' ';
          printed=[name,...rest.map(line=>fillMergeText(line,values))].join('\n');
          lineOffset=doc.heightOfString(name,options)-1;
        }
        content.push({cell,value,printed,w,size,height,lineOffset,options,clause});
      }
      const height=Math.max(row.height,...content.map(c=>c.height));
      if(top+height>doc.page.height-43){doc.addPage();top=38;}
      for(const {cell,value,printed,w,size,lineOffset,options,clause} of content){
        if(final&&/\[[^\]]*belum (?:diisi|diverifikasi)\]|#REF!|#VALUE!|\{\{|\}\}/.test(value)){
          doc.end();await done;throw new Error('V-15: Isian template belum lengkap atau mengandung error.');
        }
        const x=45+cell.x*width+2;
        const textOptions={...options,underline:lineOffset===undefined&&!!cell.underline};
        doc.fontSize(size);
        if(clause)drawStopPartyClause(doc,clause,cellFont(cell),emphasisFont,x,top,textOptions);
        else doc.font(cellFont(cell)).text(printed,x,top,textOptions);
        if(lineOffset!==undefined)drawSignatureLine(doc,x,top+lineOffset,w,cell.align);
      }
      top+=height;
    }
    const count=doc.bufferedPageRange().count;
    doc.end();const bytes=await done;if(final&&count>1)throw new Error('V-15: Template melebihi satu halaman. Perbaiki layout sebelum penerbitan.');return bytes;
  }
  doc.font('Strong').fontSize(10).text(profile.company).text(profile.division).text(`${profile.up3} - ULP ${profile.ulp}`);
  gap(12);
  const title=chosen?.title || (kind==='pt'?'BERITA ACARA PEMASUKKAN TEGANGAN':'BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN');
  doc.font('Strong').fontSize(11).text(title,{align:'center',width});
  if(kind==='stop') doc.text('( S T O P )',{align:'center',width});
  gap(kind==='stop'?STOP_HEADING_GAP:8);
  body(`No. : ${fallback(kind==='pt'?s.numberPT:s.numberSTOP)}`);
  bodyGap();
  const date=kind==='pt'?s.datePT:s.dateSTOP;
  body(`Pada hari ini, ${dateProse(date)}, bertempat di ${fallback(profile.office)}, ${profile.up3} - ULP ${profile.ulp}.`);
  bodyGap();
  body('Kami yang bertanda tangan di bawah ini:');
  bodyGap(6);
  if(kind==='pt') {
    body(`${fallback(s.supervisorTitle)} pada ${profile.company}, ${profile.division}, ${profile.up3} - ULP ${profile.ulp}.`);
    bodyGap();
    body(`Telah melakukan Pengoperasian Jaringan Aset Distribusi di wilayah ${profile.company}, ${profile.up3} - ULP ${profile.ulp}, untuk pekerjaan ${fallback(work.raw.description)} (${fallback(work.raw.customer)}).`);
    bodyGap();
    body('Adapun volume fisik yang terpasang atas aktiva-aktiva adalah sebagai berikut:');
  } else {
    body(`I. ${signerName(s.party1Name)} : ${fallback(s.party1Title)} pada ${profile.company}, ${profile.up3} - ULP ${profile.ulp}, selanjutnya disebut PIHAK PERTAMA.`);
    gap(5);
    body(`II. ${signerName(s.party2Name)} : ${fallback(s.party2Title)} pada ${profile.company}, ${profile.up3} - ULP ${profile.ulp}, selanjutnya disebut PIHAK KEDUA.`);
    gap();
    body(`Telah mengadakan Serah Terima Operasi Pengusahaan (STOP) bagian pekerjaan ${fallback(work.raw.description)} (${fallback(work.raw.customer)}) pada ${profile.company}, ${profile.up3} - ULP ${profile.ulp}.`);
    gap();
    const clause=stopPartyClauseRuns('1. PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA dan PIHAK KEDUA menerima dari PIHAK PERTAMA atas aktiva-aktiva:')!;
    doc.fontSize(10);
    drawStopPartyClause(doc,clause,'Body','StrongItalic',doc.x,doc.y,{width,lineGap:2});
  }
  bodyGap(7);
  const phbtm=['LBS','TP','CB','VT metering'];
  const base=kind==='pt'?['SUTM','SUTR','PMCB','PHBTM','Gardu Cantol','Gardu Portal','Gardu Tembok','BOX APP 3 FASA']:['SUTM','SKTM','SLTM INDOOR','Gardu Cantol','Gardu Portal','Gardu Tembok','SUTR'];
  const relevant=relevantAssetTypes(work.raw,work.assets);
  const types=[...base,...work.assets.filter(a=>a.state==='present'&&!base.includes(a.type)&&!(kind==='pt'&&phbtm.includes(a.type))).map(a=>a.type)].filter(type=>type==='PHBTM'?phbtm.some(t=>work.assets.some(a=>a.type===t&&a.state==='present')):work.assets.some(a=>a.type===type&&a.state==='present')||relevant.has(type));
  for(const type of types) {
    const asset=work.assets.find(a=>a.type===type);
    let value=asset?.state==='na'?'-':asset?.state==='present'?`${formatAssetVolume(work,asset,snapshot.volumeFormat)} ${asset.unit}`:'[belum diverifikasi]';
    if(type==='PHBTM')value=phbtm.map(component=>{const a=work.assets.find(v=>v.type===component);return `${component} ${a?.state==='na'?'-':a?.state==='present'?formatAssetVolume(work,a,snapshot.volumeFormat)+' '+a.unit+(a.detail?' ('+a.detail+')':''):'[belum diverifikasi]'}`;}).join(' / ');
    if(asset?.state==='present'&&asset.transformers?.length) value+=' / '+asset.transformers.map(t=>`${t.quantity} x ${formatVolume(t.capacity)} kVA`).join('; ');
    if(asset?.state==='present'&&asset.detail) value+=' / '+asset.detail;
    const y=doc.y;
    doc.font('Body').fontSize(9.5).text(type,56,y,{width:130});
    doc.text(':',190,y,{width:10});
    doc.text(value,202,y,{width:345,lineGap:1});
    doc.y=Math.max(doc.y,y+12.5);
  }
  const y=doc.y;
  doc.font('Body').fontSize(9.5).text('Pelaksana',56,y,{width:130}).text(':',190,y,{width:10}).text(fallback(work.raw.vendor),202,y,{width:345});
  if(kind==='stop') { const y2=doc.y+3; doc.text('No. SP/SPK',56,y2,{width:130}).text(':',190,y2,{width:10}).text(s.spkFull||`${fallback(work.raw.spkPartial)} (nomor parsial terkonfirmasi)`,202,y2,{width:345}); }
  doc.x=45;
  bodyGap(9);
  if(kind==='stop') {
    body('Termasuk segala hak dan kewajiban serta tanggung jawab atas pengelolaan pengusahaan dan pemanfaatannya secara rutin aktiva tersebut.');
    gap(6);
    body(`2. Pada Berita Acara Serah Terima Operasi Pengusahaan (STOP) ini dilampirkan percobaan pemasukan tegangan${s.attachmentReference||s.numberPT ? ' dengan referensi '+(s.attachmentReference||s.numberPT) : ''}.`);
    gap(6);
    body('Demikian Berita Acara Serah Terima Operasi Pengusahaan (STOP) ini dibuat dengan sebenarnya dan ditandatangani pada hari, tanggal, dan tempat tersebut di atas dalam rangkap 4 (empat).');
  } else body('Demikian Berita Acara Pemasukkan Tegangan ini dibuat dengan sebenarnya dan ditandatangani pada hari, tanggal, dan tempat tersebut di atas.');
  gap(13);
  let signatureY=doc.y;
  const signature=(x:number,label:string,party:string,name:string,title:string)=> {
    doc.font('Body').fontSize(10).text(label,x,signatureY,{width:220,align:'center'});
    doc.font('Strong').text(party,x,doc.y+2,{width:220,align:'center'});
    doc.font('Strong').text(text(name)||' ',x,signatureY+70,{width:220,align:'center',lineGap:SIGNATURE_EXTRA_SPACE});
    drawSignatureLine(doc,x,doc.y-1,220,'center');
    doc.font('Body').text(fallback(title),x,doc.y+2,{width:220,align:'center'});
  };
  if(kind==='pt') {
    body(`${profile.city}, ${validDate(date)?dateLabel(date).replace(/^.*?, /,''):'[tanggal belum diisi]'}`,{align:'right'});
    doc.y+=8;
    signatureY=doc.y;
    signature(323,'Yang membuat','',s.makerName,s.makerTitle);
  } else {signature(45,'Yang Menyerahkan','PIHAK KESATU',s.party1Name,s.party1Title);signature(330,'Yang Menerima','PIHAK KEDUA',s.party2Name,s.party2Title);}
  const overflow=doc.bufferedPageRange().count>1||doc.y>doc.page.height-43;
  doc.end();
  const output=await done;
  if(final&&overflow) throw new Error('V-15: Isi melampaui satu halaman. Ringkas rincian atau sahkan format halaman lanjutan sebelum final.');
  const values=mergeValues(snapshot,kind);
  if(final&&[...templateFields(chosen,kind)].some(field=>/#REF!|#VALUE!|#ERROR!|\[belum (?:diisi|diverifikasi)\]/.test(values[field]??''))) throw new Error('V-15: Error atau placeholder tersisa dalam isi surat.');
  return output;
}
