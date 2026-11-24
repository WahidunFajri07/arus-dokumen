// Rebuild only when the supplied source workbook changes. Never imports source identities.
import * as XLSX from 'xlsx';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {CIRI_FORM,CIRI_ORGANIZATION} from '../shared/ciri-fix.ts';
const ciri=process.argv.includes('--ciri-fix');
const sourceName=ciri?CIRI_FORM:'contoh FORM BA STOP .cirebon (1).xls';
const bytes=readFileSync(new URL('../../'+sourceName,import.meta.url));
const sheet=XLSX.read(bytes,{type:'buffer',cellStyles:true}).Sheets['BASTOP CAB'];
const sourceHash=createHash('sha256').update(bytes).digest('hex');
function make(kind){
 const start=kind==='pt'?1:57,end=kind==='pt'?(ciri?44:43):106,last=kind==='pt'?11:12;
 const widths=Array.from({length:last+1},(_,i)=>sheet['!cols'][i].wpx),total=widths.reduce((a,b)=>a+b,0);
 const x=c=>widths.slice(0,c).reduce((a,b)=>a+b,0)/total;
 const rows=Array.from({length:end-start+1},(_,i)=>({height:12,cells:[]}));
 const set=(address,value,{bold=false,italic=false,underline=false,align='left',size=9,endCol=last+1}={})=>{
  const {r,c}=XLSX.utils.decode_cell(address);rows[r-start+1].cells.push({id:address,text:value,x:x(c),width:x(endCol)-x(c),bold,italic,underline,align,size});
 };
 const full=(r,value,options)=>{rows[r-start].cells=[];set('A'+r,value,options);};
 // Copy the source's literal wording and blank rows first, excluding cached/formula data.
 for(let r=start;r<=end;r++)for(let c=0;c<=last;c++){
  const address=XLSX.utils.encode_cell({r:r-1,c}),cell=sheet[address];if(!cell||!String(cell.v??'').trim())continue;
  if(ciri&&(c===12||(c>=11&&/^\s*(?:BACA KOLOM|KOLOM\s*->|FORMAT ISINYA|ALAMAT TETAP)/i.test(String(cell.v)))))continue;
  const merge=sheet['!merges']?.find(m=>m.s.r===r-1&&m.s.c===c);
  let endCol=merge?Math.min(last+1,merge.e.c+1):last+1;
  if(!merge)for(let next=c+1;next<=last;next++)if(String(sheet[XLSX.utils.encode_cell({r:r-1,c:next})]?.v??'').trim()){endCol=next;break;}
  set(address,String(cell.v),{endCol});
 }
 full(start,ciri?CIRI_ORGANIZATION.company.toUpperCase():'{{perusahaan}}');
 full(start+1,ciri?CIRI_ORGANIZATION.division.toUpperCase():'{{unit_induk}}');
 full(start+2,`${ciri?CIRI_ORGANIZATION.up3.toUpperCase():'{{up3}}'} - ULP {{ulp}}`);
 full(start+4,String(sheet['A'+(start+4)].v),{bold:true,align:'center',size:10});
 full(start+6,'No. : {{nomor_surat}}');
 full(start+8,'Pada hari ini, {{tanggal_terbilang}}, bertempat '+(kind==='pt'?'di':''));
 full(start+9,(kind==='stop'?'di ':'')+(ciri?'':'{{kantor}} ')+'{{perusahaan}} {{unit_induk}}, {{up3}}'+(ciri?'.':' - ULP {{ulp}}.'));
 if(kind==='pt'){
  rows[13].cells=[];set('A14','{{jabatan_pengoperasian}}',{endCol:4});set('E14',':',{endCol:5});set('F14','Pada {{perusahaan}} {{unit_induk}}');
  rows[14].cells=[];set('F15','{{up3}} - ULP {{ulp}}.');
  if(ciri){
   full(12,'Kami yang bertanda tangan di bawah ini,');
   full(14,'dari {{perusahaan}} {{unit_induk}}, {{up3}} - ULP {{ulp}},');
   rows[14].cells=[];
   full(17,'telah melakukan Pengoperasian Jaringan Aset Distribusi');
  }
  full(18,'diwilayah {{perusahaan}} {{unit_induk}}, {{up3}} - ULP {{ulp}}');
  for(const [r,key] of [[22,'sutm'],[23,'sutr'],[24,'pmcb'],[26,'gardu_cantol'],[27,'gardu_portal'],[28,'gardu_tembok'],[29,'box_app_3_fasa']]){
   set('F'+r,'{{volume_'+key+'}}',{endCol:6});
   if(r>=26&&r<=28)set('H'+r,'{{kapasitas_'+key+'}}',{endCol:9});
  }
  rows[24].cells=rows[24].cells.filter(c=>c.id!=='G25');set('G25','{{rincian_phbtm}}');
  if(ciri){rows[29].cells=[];set('A30',String(sheet.A30.v),{endCol:4});set('E30',':',{endCol:5});}
  set('F30','{{pelaksana}}');
  rows[35].cells=[];set('J36','{{kota}}, {{tanggal_ba}}',{align:'center'});
  rows[36].cells=[];set('J37','Yang membuat',{align:'center'});
  rows[37].cells=[];
  rows[42].cells=[];set('J43','({{nama_pembuat}})',{align:'center'});
  if(ciri){rows[43].cells=[];set('J44','{{jabatan_pembuat}}',{align:'center'});}
  else set('J38','{{jabatan_pembuat}}',{align:'center'});
 }else{
  full(62,String(sheet.A62.v),{bold:true,align:'center',size:10});
  for(const [r,roman,party] of [[70,'I.','pertama'],[72,'II.','kedua']]){
   rows[r-start].cells=[];set('A'+r,roman+' {{nama_pihak_'+party+'}}',{endCol:4,bold:true});set('E'+r,':',{endCol:5});set('F'+r,'{{jabatan_pihak_'+party+'}} pada {{perusahaan}} {{unit_induk}}');
   rows[r+1-start].cells=[];set('F'+(r+1),'{{up3}} - ULP {{ulp}} yg selanjutnya disebut PIHAK '+party.toUpperCase());
  }
  full(75,'Telah mengadakan Serah Terima Operasi Pengusahaan (STOP) bagian {{pekerjaan}}');
  full(76,'{{perusahaan}} {{unit_induk}}, {{up3}} - ULP {{ulp}}.');
  for(const [r,key] of [[81,'sutm'],[82,'sktm'],[83,'sltm_indoor'],[84,'gardu_cantol'],[85,'gardu_portal'],[86,'gardu_tembok'],[87,'sutr']]){
   rows[r-start].cells=rows[r-start].cells.filter(c=>!c.id.startsWith('F'));set('F'+r,'{{rincian_'+key+'}}');
  }
  for(const [r,key] of [[88,'pelaksana'],[89,'nomor_spk']]){rows[r-start].cells=rows[r-start].cells.filter(c=>!c.id.startsWith('F'));set('F'+r,'{{'+key+'}}');}
  for(const [r,key] of [[105,'nama'],[106,'jabatan']]){
   rows[r-start].cells=[];
   const signature=party=>ciri&&r===105?'({{'+key+'_pihak_'+party+'}})':'{{'+key+'_pihak_'+party+'}}';
   const style={align:'center',bold:r===105,underline:!ciri&&r===105};
   set('C'+r,signature('pertama'),{...style,endCol:6});set('I'+r,signature('kedua'),{...style,endCol:12});
  }
  for(const r of [100,101])for(const cell of rows[r-start].cells){cell.align='center';cell.bold=r===101;cell.italic=r===101;}
 }
 const addedAssetRows=[];
 // Use the spare space before the separator to fit the label at the asset table's font size.
 if(ciri&&kind==='stop')addedAssetRows.push({height:12,cells:[
  {id:'box-app-name',text:'   BOX APP 3 FASA',x:x(0),width:x(4)+(x(5)-x(4))/3-x(0),size:9},
  {id:'box-app-separator',text:':',x:x(4),width:x(5)-x(4),size:9},
  {id:'box-app-quantity',text:'{{rincian_box_app_3_fasa}}',x:x(5),width:1-x(5),size:9},
 ]});
 // Uncommon installed assets must not disappear from a source form with a fixed list.
 addedAssetRows.push({height:0,cells:[{id:'extra-assets',text:'{{aktiva_lainnya}}',x:x(0),width:1,size:9}]});
 rows.splice((kind==='pt'?30:88)-start,0,...addedAssetRows);
 // Keep room for wrapped job/official names while retaining the source's signature gap.
 if(ciri&&kind==='stop')for(const [i,row] of rows.entries())if(!row.cells.length&&i+start<102)row.height=6;
 if(ciri)for(const row of rows)row.cells.sort((a,b)=>a.x-b.x);
 return {format:'builtin',sourceName,sourceHash,sheet:'BASTOP CAB',range:`A${start}:${kind==='pt'?'L':'M'}${end}`,rows,warnings:[ciri?'CIRI FIX mengikuti dua blok surat Cirebon. Pratinjau template memakai data dummy.':'Format ASLI dari blok surat BASTOP CAB. Identitas, nomor, tanggal, pejabat, dan volume memakai data proses; pratinjau memakai data dummy.'],fontFamily:'sans'};
}
const layouts={pt:make('pt'),stop:make('stop')};
if(ciri){
 const entries=Object.entries(layouts).map(([kind,{rows,...metadata}])=>` ${kind}:{...${JSON.stringify(metadata)},rows:[\n${rows.map(row=>'  '+JSON.stringify(row)).join(',\n')}\n ]}`);
 writeFileSync(new URL('../shared/ciri-layouts.ts',import.meta.url),`// Generated by scripts/build-original-templates.mjs --ciri-fix.\nimport type {LetterLayout} from './templates.ts';\n\nexport const CIRI_LAYOUTS:Record<'pt'|'stop',LetterLayout>={\n${entries.join(',\n')}\n};\n`);
}else{
const content=`// Generated from the supplied workbook by scripts/build-original-templates.mjs.\nimport type {LetterLayout} from './templates.ts';\nexport const ORIGINAL_LAYOUTS:Record<'pt'|'stop',LetterLayout>=${JSON.stringify(layouts,null,1)};\nconst signature=(l:LetterLayout)=>JSON.stringify([l.format,l.sourceName,l.sourceHash,l.sheet,l.range,l.fontFamily,l.rows.map(r=>[r.height,r.cells.map(c=>[c.id,c.text,c.x,c.width,c.bold||false,c.italic||false,c.underline||false,c.align||'left',c.size||10])]),l.warnings]);\nexport function originalLayoutKind(layout?:LetterLayout):'pt'|'stop'|undefined {if(!layout)return;return (['pt','stop'] as const).find(k=>signature(layout)===signature(ORIGINAL_LAYOUTS[k]));}\n`;
writeFileSync(new URL('../shared/original-layouts.ts',import.meta.url),content);
}
