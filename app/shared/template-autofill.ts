import {CIRI_LAYOUTS} from './ciri-layouts.ts';
import type {Kind} from './domain.ts';
import type {LetterLayout} from './templates.ts';

export const CIREBON_MAPPING_NOTICE='Isian formulir Cirebon dipetakan otomatis. Periksa hasilnya sebelum mengaktifkan template.';

const forms={
 pt:{title:5,start:1,lastRequired:43,heading:/^BERITA ACARA PEMASUK+AN TEGANGAN$/i,anchors:[
  ['A22','SUTM'],['A23','SUTR'],['A24','PMCB'],['A25','PHBTM'],['A26','GARDUCANTOL'],
  ['A29','BOXAPP3FASA'],['A30','PELAKSANA'],['J37','YANGMEMBUAT'],
 ]},
 stop:{title:61,start:57,lastRequired:106,heading:/^BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN$/i,anchors:[
  ['A62','STOP'],['A81','SUTM'],['A82','SKTM'],['A83','SLTMINDOOR'],['A84','GARDUCANTOL'],
  ['A87','SUTR'],['A88','PELAKSANA'],['C100','YANGMENYERAHKAN'],['I100','YANGMENERIMA'],
 ]},
} as const;

const standardText:Record<string,string>={
 A1:'{{perusahaan}}',A2:'{{unit_induk}}',A3:'{{up3}} - ULP {{ulp}}',
 A10:'{{kantor}}, {{perusahaan}} {{unit_induk}}, {{up3}}.',
 A57:'{{perusahaan}}',A58:'{{unit_induk}}',A59:'{{up3}} - ULP {{ulp}}',
 A66:'di {{kantor}}, {{perusahaan}} {{unit_induk}}, {{up3}}.',
};
const hasPlaceholder=(text:string)=>text.includes('{{');
const normalized=(text:string)=>text.toUpperCase().replace(/[^A-Z0-9]/g,'');
const headingText=(text:string)=>text.trim().replace(/\s+/g,' ');

export function restoreCirebonPtSignerBlock(layout:LetterLayout):LetterLayout|undefined {
 if(layout.sourceName!==CIRI_LAYOUTS.pt.sourceName&&!layout.warnings.includes(CIREBON_MAPPING_NOTICE))return;
 const index=layout.rows.findIndex(row=>row.cells.length===1&&row.cells[0].text.trim()==='dari {{perusahaan}} {{unit_induk}}, {{up3}} - ULP {{ulp}},');
 const address=layout.rows[index]?.cells[0]?.id.match(/^A(\d+)$/);
 const intro=layout.rows[index-2];
 if(!address||!intro||intro.cells.length!==1||!/^Kami yang bertanda tangan di bawah ini\s*[:,]$/i.test(intro.cells[0].text.trim())||layout.rows[index+1]?.cells.length!==0)return;
 const offset=Number(address[1])-14;
 const reference=CIRI_LAYOUTS.pt.rows.slice(13,15);
 const rows=[...layout.rows];
 rows[index-2]={...intro,cells:[{...intro.cells[0],text:'Kami yang bertanda tangan di bawah ini :'}]};
 for(const [position,row] of reference.entries()){
  rows[index+position]={...rows[index+position],cells:row.cells.map(cell=>({...cell,id:cell.id.replace(/\d+$/,number=>String(Number(number)+offset))}))};
 }
 return {...layout,rows};
}

export function autoMapCirebonTemplate(layout:LetterLayout,requestedKind?:Kind):LetterLayout|undefined {
 if(layout.format!=='excel'||!layout.range||layout.warnings.includes(CIREBON_MAPPING_NOTICE))return;
 const bounds=layout.range.match(/^A(\d+):[A-Z]+(\d+)$/);
 if(!bounds)return;
 const [start,end]=bounds.slice(1).map(Number),sourceCells=layout.rows.flatMap(row=>row.cells);
 const source=new Map(sourceCells.map(cell=>[cell.id,cell]));
 const headings=sourceCells.filter(cell=>forms.pt.heading.test(headingText(cell.text))||forms.stop.heading.test(headingText(cell.text)));
 if(headings.length!==1)return;
 const [heading]=headings,kind=forms.pt.heading.test(headingText(heading.text))?'pt':'stop';
 if(requestedKind&&kind!==requestedKind)return;
 const form=forms[kind];
 const titleRow=heading.id.match(/^A(\d+)$/);
 if(!titleRow)return;
 const offset=Number(titleRow[1])-form.title;
 const leadingRows=form.start+offset-start;
 if(leadingRows<0||end<form.lastRequired+offset||layout.rows.slice(0,leadingRows).some(row=>row.cells.length))return;
 const shifted=(id:string)=>id.replace(/^([A-Z]+)(\d+)$/,(_,col:string,row:string)=>col+(Number(row)+offset));
 if(!form.anchors.every(([id,value])=>normalized(source.get(shifted(id))?.text??'')===value))return;

 const reference=CIRI_LAYOUTS[kind];
 // The earlier PT form prints the title at J38, above the signature instead of below it.
 const roleAt38=kind==='pt'&&!source.has(shifted('J44'))&&(source.has(shifted('J38'))||end<44+offset);
 const roleCell=roleAt38?reference.rows.flatMap(row=>row.cells).find(cell=>cell.id==='J44'):undefined;
 let sourceIndex=leadingRows,referenceRow=form.start;
 const rows:LetterLayout['rows']=[];
 for(const row of reference.rows){
  const first=row.cells[0]?.id;
  if(first==='extra-assets'||first==='box-app-name'){rows.push(row);continue;}
  const current=layout.rows[sourceIndex++],rowNumber=referenceRow++;
  if(roleAt38&&rowNumber===44){
   if(current?.cells.length)rows.push(current);
   continue;
  }
  const cells=roleCell&&rowNumber===38?[{...roleCell,id:'J38'}]:row.cells;
  const addresses=new Set(cells.map(cell=>shifted(cell.id)));
  // Keep the existing row geometry when a user mapped a cell outside the standard form.
  if(current?.cells.some(cell=>hasPlaceholder(cell.text)&&!addresses.has(cell.id))){
   rows.push(current);
   continue;
  }
  rows.push({...row,cells:cells.map(cell=>{
   const id=shifted(cell.id),original=source.get(id),text=standardText[cell.id]??cell.text;
   return {...cell,id,text:original&&(hasPlaceholder(original.text)||!hasPlaceholder(text))?original.text:text};
  })});
 }
 rows.push(...layout.rows.slice(sourceIndex).filter(row=>row.cells.length));
 return {...layout,titleCellId:heading.id,fontFamily:reference.fontFamily,rows,warnings:[CIREBON_MAPPING_NOTICE,...layout.warnings.slice(0,19)]};
}
