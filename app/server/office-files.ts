import {inflateRawSync} from 'node:zlib';
export type XmlNode={name:string;attrs:Record<string,string>;children:XmlNode[];text:string};
const entity=(s:string)=>s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v:string)=>v[0]==='#'?String.fromCodePoint(v[1]?.toLowerCase()==='x'?parseInt(v.slice(2),16):Number(v.slice(1))):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"} as any)[v]);
export function xml(input:string):XmlNode {
 if(/<!DOCTYPE|<!ENTITY/i.test(input))throw new Error('Deklarasi XML eksternal tidak didukung.');
 const root:XmlNode={name:'root',attrs:{},children:[],text:''},stack=[root];let count=0;
 for(const part of input.match(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>|[^<]+/g)||[]){
  if(part.startsWith('<!--')||part.startsWith('<?'))continue;
  if(part.startsWith('</')){if(stack.length===1||stack.at(-1)!.name!==part.slice(2,-1).trim().split(':').at(-1))throw new Error('XML dokumen tidak valid.');stack.pop();continue;}
  if(part.startsWith('<![CDATA[')){stack.at(-1)!.text+=part.slice(9,-3);continue;}
  if(part.startsWith('<')){if(++count>100000||stack.length>100)throw new Error('Struktur dokumen terlalu besar.');const name=part.match(/^<([^\s/>]+)/)?.[1];if(!name)throw new Error('XML dokumen tidak valid.');const node:XmlNode={name:name.split(':').at(-1)!,attrs:{},children:[],text:''};for(const a of part.matchAll(/([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))node.attrs[a[1].split(':').at(-1)!]=entity(a[2]??a[3]);stack.at(-1)!.children.push(node);if(!part.endsWith('/>'))stack.push(node);}
  else stack.at(-1)!.text+=entity(part);
 }
 if(stack.length!==1)throw new Error('XML dokumen tidak lengkap.');return root;
}
export const descendants=(node:XmlNode,name:string):XmlNode[]=>node.children.flatMap(c=>[...(c.name===name?[c]:[]),...descendants(c,name)]);
export const first=(node:XmlNode,name:string)=>descendants(node,name)[0];
export const wordText=(node:XmlNode):string=>node.name==='t'?node.text:node.name==='tab'?'\t':node.name==='br'?'\n':node.children.map(wordText).join('');
export function unzipDocument(bytes:Buffer) {
 if(bytes.length>20*1024*1024||bytes.readUInt32LE(0)!==0x04034b50)throw new Error('File DOCX tidak valid.');
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw new Error('Arsip DOCX tidak lengkap.');
 const entries=bytes.readUInt16LE(end+10);if(entries>2000)throw new Error('Terlalu banyak bagian DOCX.');let pos=bytes.readUInt32LE(end+16),total=0;
 const files=new Map<string,Buffer>();
 for(let i=0;i<entries;i++){
  if(pos+46>bytes.length||bytes.readUInt32LE(pos)!==0x02014b50)throw new Error('Arsip DOCX tidak valid.');
  const flags=bytes.readUInt16LE(pos+8),method=bytes.readUInt16LE(pos+10),size=bytes.readUInt32LE(pos+24),packed=bytes.readUInt32LE(pos+20),n=bytes.readUInt16LE(pos+28),extra=bytes.readUInt16LE(pos+30),comment=bytes.readUInt16LE(pos+32),offset=bytes.readUInt32LE(pos+42),name=bytes.subarray(pos+46,pos+46+n).toString('utf8');
  total+=size;if(total>50*1024*1024||flags&1)throw new Error('DOCX terenkripsi atau hasil ekstraksinya melebihi 50 MB.');
  if(files.has(name))throw new Error('Bagian DOCX berulang.');
  if(offset+30>bytes.length||bytes.readUInt32LE(offset)!==0x04034b50)throw new Error('Bagian DOCX tidak valid.');
  const start=offset+30+bytes.readUInt16LE(offset+26)+bytes.readUInt16LE(offset+28);if(start+packed>bytes.length)throw new Error('Bagian DOCX terpotong.');
  if(name.endsWith('.xml')&&name.startsWith('word/')){const data=method===0?bytes.subarray(start,start+packed):method===8?inflateRawSync(bytes.subarray(start,start+packed),{maxOutputLength:Math.min(size+1,50*1024*1024)}):undefined;if(!data||data.length!==size)throw new Error('Kompresi DOCX tidak didukung.');files.set(name,data);}
  pos+=46+n+extra+comment;
 }
 if(!files.has('word/document.xml'))throw new Error('File bukan dokumen Word DOCX.');return files;
}
