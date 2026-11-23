import * as XLSX from 'xlsx';
import type {LetterLayout,TemplateCell,TemplateRow} from '../shared/templates.ts';
import {readBook} from './importer.ts';
import {xml,first,descendants,wordText,unzipDocument,type XmlNode} from './office-files.ts';
import {hash} from './store.ts';
const warning='Periksa PDF hasil impor. Font, tinggi baris, posisi, dan pemisahan halaman dapat berbeda dari aplikasi Office. Gambar, grafik, serta objek tertanam tidak diimpor; gunakan template teks dan tabel.';
export function inspectMaster(bytes:Buffer,name:string,profileOnly=false) {
 if(/\.docx$/i.test(name)){const layout=wordLayout(bytes,name,profileOnly);return {format:'docx',sheets:[],layout};}
 if(!/\.xlsx?$/i.test(name))throw new Error('Gunakan .xls, .xlsx, atau .docx.');
 const book=readBook(bytes);
 return {format:'excel',sheets:book.SheetNames.map((name,index)=>{
  const s=book.Sheets[name],bounds=XLSX.utils.decode_range(s['!ref']||'A1');
  const populated=Object.entries(s).filter(([a,c])=>!a.startsWith('!')&&String(c.v??'').trim()).map(([a,c])=>({row:XLSX.utils.decode_cell(a).r,value:String(c.v)}));
  const titles=populated.filter(c=>/^BERITA\s+ACARA/i.test(c.value.trim())).map(c=>({row:c.row,kind:/PEMASUK/i.test(c.value)?'pt':'stop'})).sort((a,b)=>a.row-b.row);
  const areas=titles.map((t,i)=>{const start=Math.max(0,t.row-4),limit=i+1<titles.length?Math.max(t.row,titles[i+1].row-5):Math.min(t.row+65,bounds.e.r),end=Math.max(t.row,...populated.filter(c=>c.row>=start&&c.row<=limit).map(c=>c.row));return {kind:t.kind,range:XLSX.utils.encode_range({s:{c:0,r:start},e:{c:Math.min(12,bounds.e.c),r:end}})};});
  return {name,range:s['!ref']||'A1',hidden:!!book.Workbook?.Sheets?.[index]?.Hidden,areas};
 })};
}
export function excelLayout(bytes:Buffer,name:string,sheetName:string,range:string):LetterLayout {
 if(!range.includes(':'))range=range+':'+range;
 if(!/^[A-Z]{1,3}[1-9]\d*:[A-Z]{1,3}[1-9]\d*$/.test(range))throw new Error('Area surat harus seperti A1:M45.');
 const b=readBook(bytes,true),s=b.Sheets[sheetName];if(!s)throw new Error('Sheet tidak ditemukan.');const ix=b.SheetNames.indexOf(sheetName);if(b.Workbook?.Sheets?.[ix]?.Hidden)throw new Error('Gunakan sheet terlihat untuk template.');
 const area=XLSX.utils.decode_range(range),bounds=XLSX.utils.decode_range(s['!ref']||'A1');
 if(area.e.r<area.s.r||area.e.c<area.s.c||area.e.r>bounds.e.r||area.e.c>bounds.e.c||area.e.r-area.s.r>150||area.e.c-area.s.c>25)throw new Error('Pilih area surat maksimal 151 baris dan 26 kolom di dalam sheet.');
 const rows:TemplateRow[]=[];const columns=Array.from({length:area.e.c-area.s.c+1},(_,i)=>s['!cols']?.[area.s.c+i]?.wpx||64),total=columns.reduce((a,b)=>a+b,0);
 const position=(c:number)=>columns.slice(0,c-area.s.c).reduce((a,b)=>a+b,0)/total;
 for(let r=area.s.r;r<=area.e.r;r++){
  const cells:TemplateCell[]=[];
  for(let c=area.s.c;c<=area.e.c;c++){
   const address=XLSX.utils.encode_cell({r,c}),cell=s[address];if(!cell)continue;
   const merged=s['!merges']?.find(m=>r>=m.s.r&&r<=m.e.r&&c>=m.s.c&&c<=m.e.c);if(merged&&(merged.s.r!==r||merged.s.c!==c))continue;
   const value=cell.t==='e'?String(cell.w||'#ERROR!'):cell.f&&cell.v===undefined?'#FORMULA!':String(cell.w??cell.v??'');if(!value.trim())continue;
   let end=merged?Math.min(merged.e.c,area.e.c)+1:area.e.c+1;
   if(!merged)for(let next=c+1;next<=area.e.c;next++)if(String(s[XLSX.utils.encode_cell({r,c:next})]?.v??'').trim()){end=next;break;}
   cells.push({id:address,text:value,x:position(c),width:position(end)-position(c),bold:/BERITA\s+ACARA|^PT\.\s*PLN/i.test(value),align:/BERITA\s+ACARA|^\(\s*S\s*T\s*O\s*P/.test(value)?'center':'left',size:10});
  }
  rows.push({height:s['!rows']?.[r]?.hpt||12,cells});
 }
 if(!rows.some(r=>r.cells.length))throw new Error('Area surat kosong.');
 return {format:'excel',sourceName:name,sourceHash:hash(bytes),sheet:sheetName,range,rows,warnings:[warning,'Rumus Excel tidak dihitung. Ubah nilai yang berubah menjadi penanda {{isian}}.']};
}
function wordLayout(bytes:Buffer,name:string,profileOnly=false):LetterLayout {
 const files=unzipDocument(bytes),root=xml(files.get('word/document.xml')!.toString('utf8')),body=first(root,'body');if(!body)throw new Error('Isi dokumen Word tidak ditemukan.');
 if(!profileOnly&&(descendants(root,'drawing').length||descendants(root,'pict').length||descendants(root,'object').length))throw new Error('Word memuat gambar atau objek yang belum didukung. Gunakan salinan dengan teks dan tabel saja; bagian gambar tidak akan dibuang secara diam-diam.');
 if(descendants(root,'altChunk').length||descendants(root,'del').length||descendants(root,'ins').length)throw new Error('Selesaikan perubahan terlacak atau konten tertanam di Word terlebih dahulu.');
 let count=0;const rows:TemplateRow[]=[];
 const paragraph=(p:XmlNode,x=0,width=1):TemplateCell=>{const style=first(p,'pStyle')?.attrs.val||'',size=Number(first(p,'sz')?.attrs.val||20)/2,align=first(p,'jc')?.attrs.val;return {id:'P'+(++count),text:wordText(p),x,width,bold:!!first(p,'b')||/^Heading|Title/.test(style),size:Math.min(18,Math.max(8,size)),align:align==='center'||align==='right'?align:'left'};};
 const add=(container:XmlNode)=>{for(const block of container.children){if(block.name==='p')rows.push({height:8,cells:[paragraph(block)]});else if(block.name==='tbl'){for(const row of block.children.filter(c=>c.name==='tr')){const cells=row.children.filter(c=>c.name==='tc');const widths=cells.map(c=>Math.max(1,Number(first(c,'tcW')?.attrs.w||1000))),total=widths.reduce((a,b)=>a+b,0);let x=0;rows.push({height:16,cells:cells.map((c,i)=>{const p=first(c,'p')||c,result={...paragraph(p,x,widths[i]/total),text:c.children.filter(n=>n.name==='p').map(wordText).join('\n')};x+=widths[i]/total;return result;})});}}else if(block.name==='sdt'){const content=first(block,'sdtContent');if(content)add(content);}}};
 const appendPart=(pattern:RegExp,element:string)=>{const part=[...files].find(([file])=>pattern.test(file));if(!part)return;const tree=xml(part[1].toString('utf8'));if(!profileOnly&&(descendants(tree,'drawing').length||descendants(tree,'pict').length))throw new Error('Kop atau footer Word memuat gambar. Gunakan template teks dan tabel untuk versi ini.');const content=first(tree,element);if(content)add(content);};
 appendPart(/^word\/header\d+\.xml$/,'hdr');
 add(body);
 appendPart(/^word\/footer\d+\.xml$/,'ftr');
 if(!rows.some(r=>r.cells.some(c=>c.text.trim())))throw new Error('Dokumen Word tidak mempunyai teks.');if(count>700)throw new Error('Dokumen terlalu panjang untuk template satu surat.');
 return {format:'docx',sourceName:name,sourceHash:hash(bytes),rows,warnings:[warning]};
}
