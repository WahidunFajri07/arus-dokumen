import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {after,test} from 'node:test';
import * as XLSX from 'xlsx';
import {getDocument,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {CIRI_TEMPLATE_IDS} from '../shared/ciri-fix.ts';
import {validate,type Template,type WorkView} from '../shared/domain.ts';
import {printedTitleCell} from '../shared/templates.ts';
import {correctionGuidance} from '../shared/correction-guidance.ts';
import {issueGroup} from '../shared/workflow.ts';

const scratch=mkdtempSync(join(tmpdir(),'arus-ciri-test-'));
process.env.ARUS_DATA_DIR=scratch;
const {app}=await import('../server/api.ts');
const {db,records,getWork,snapshot,templates,getTemplateById,saveTemplate}=await import('../server/store.ts');
const {inspectBook,commitImport}=await import('../server/importer.ts');
const {renderPDF}=await import('../server/pdf.ts');
const {renderExcel}=await import('../server/excel.ts');
const {sampleSnapshot}=await import('../server/master-samples.ts');
const {recoverVolumeSources}=await import('../server/recover-volume-sources.ts');
const {recoverCiriGardu}=await import('../server/recover-ciri-gardu.ts');
const {checkSequenceClaims}=await import('../server/sequences.ts');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const address=server.address();
assert(address&&typeof address!=='string');
const base=`http://127.0.0.1:${address.port}/api`;
let cookie='';

after(async()=>{
  await new Promise<void>(done=>server.close(()=>done()));
  db.close();
  for(const dir of ['uploads','artifacts']){
    const folder=join(scratch,dir);
    for(const name of readdirSync(folder))unlinkSync(join(folder,name));
    rmdirSync(folder);
  }
  for(const name of readdirSync(scratch))unlinkSync(join(scratch,name));
  rmdirSync(scratch);
});

async function request(route:string,method='GET',data?:object,status=200) {
  const headers:Record<string,string>={Cookie:cookie,'X-Requested-With':'arus'};
  if(data&&!(data instanceof FormData))headers['Content-Type']='application/json';
  const response=await fetch(base+route,{method,headers,body:data instanceof FormData?data:data&&JSON.stringify(data)});
  assert.equal(response.status,status,`${method} ${route}: ${response.status===status?'':await response.text()}`);
  return response;
}

function workbook() {
  const book=XLSX.utils.book_new();
  const report=XLSX.utils.aoa_to_sheet([
    ['DAFTAR PEKERJAAN UJI'],
    ['NO','ULP','NO WO','NAMA PELANGGAN DARI RAB','PEKERJAAN','NO SPK (HANYA ANGKA)','VENDOR','TANGGAL','TANGGAL AKHIR','SUTR','SUTM','CANTOL','PORTAL','TEMBOK','TL TEKNIK','MANAJER ULP','ASMAN JARINGAN','NYALA','BOX APP 3 FASA'],
    [8,'CIREBON KOTA','WO-UJI','PELANGGAN UJI','PEKERJAAN JARINGAN UJI','123','PT VENDOR UJI',46054,46090,0.23456789,0,1,'-','-','PEMBUAT UJI','MANAJER UNIT UJI','ASMAN UJI','SELESAI DAN NYALA',1],
    [9,'CIREBON KOTA','WO-UJI','PELANGGAN LAIN','PEKERJAAN LAIN','123','PT VENDOR UJI',46055,46090,0,0.4,1,'-','-','TL . Teknik','MANAJER ULP CIREBON KOTA','ASMAN JARINGAN UP3 CIREBON','SELESAI DAN NYALA'],
    [10,'CIREBON KOTA','WO-BEDA','PELANGGAN AMBIGU','PEKERJAAN BELUM COCOK','125','PT VENDOR UJI',46055,46090,0,0.4,1,'-','-','PEMBUAT UJI','MANAJER UNIT UJI','ASMAN UJI','SELESAI DAN NYALA'],
    [11,'CIREBON KOTA','WO-KOSONG','PELANGGAN TANPA AKTIVA','PEKERJAAN UJI TANPA AKTIVA','126','PT VENDOR UJI',46055,46090,0,0,'-','-','-','TL Teknik','Manajer ULP','Asman Jaringan UP3 Cirebon','SELESAI DAN NYALA'],
  ]);
  report.J3.z='0.000000';
  const detail=XLSX.utils.aoa_to_sheet([
    ['NO WO','ULP','NO SPK (HANYA ANGKA)','NAMA PELANGGAN DARI RAB','PEKERJAAN','TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250','TRAFO 400 OD','TRAFO 400 ID'],
    ['WO-UJI','CIREBON KOTA','123','PELANGGAN LAIN','PEKERJAAN LAIN',1,0,0,0,0,0],
    ['WO-UJI','CIREBON KOTA','123','PELANGGAN UJI','PEKERJAAN JARINGAN UJI',0,0,1,0,0,0],
    ['WO-BEDA','CIREBON KOTA','125','PELANGGAN AMBIGU','PEKERJAAN BELUM COCOK',0,1,0,0,0,0],
    ['WO-BEDA','CIREBON KOTA','125','PELANGGAN AMBIGU','PEKERJAAN BELUM COCOK',0,0,1,0,0,0],
  ]);
  XLSX.utils.book_append_sheet(book,detail,'DETAIL');
  XLSX.utils.book_set_sheet_visibility(book,'DETAIL',1);
  XLSX.utils.book_append_sheet(book,report,'WO UJI');
  return new Uint8Array(XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer);
}

async function pdfLayout(data:ArrayBuffer|Uint8Array,readLines=false) {
  const pdfTask=getDocument({data:new Uint8Array(data),useSystemFonts:true}),pdf=await pdfTask.promise;
  try {
    assert.equal(pdf.numPages,1);
    const page=await pdf.getPage(1);
    const content=await page.getTextContent();
    const items=content.items.filter(item=>'str' in item).map(item=>({text:item.str,x:item.transform[4],y:item.transform[5]}));
    const lines:{width:number;y:number;weight:number}[]=[];
    if(readLines){
      const {fnArray,argsArray}=await page.getOperatorList();
      let weight=1;
      fnArray.forEach((fn,i)=>{
        if(fn===OPS.setLineWidth)weight=argsArray[i][0];
        if(fn!==OPS.constructPath)return;
        const [op,,bounds]=argsArray[i];
        if(op===OPS.stroke&&bounds&&bounds[1]===bounds[3]){
          lines.push({width:Math.round(bounds[2]-bounds[0]),y:page.view[3]-bounds[1],weight});
        }
      });
    }
    return {items,lines};
  } finally {await pdfTask.destroy();}
}

async function pdfItems(data:ArrayBuffer|Uint8Array) {
  return (await pdfLayout(data)).items;
}

test('BA STOP emphasizes both party labels inline in PDF and Excel',async()=>{
  const template=getTemplateById(CIRI_TEMPLATE_IDS.stop)!;
  const sample=sampleSnapshot(template);
  const pdfTask=getDocument({data:new Uint8Array(await renderPDF(sample,'stop',true)),useSystemFonts:true,fontExtraProperties:true}),pdf=await pdfTask.promise;
  try {
    const page=await pdf.getPage(1);
    await page.getOperatorList();
    const {items}=await page.getTextContent();
    const textItems=items.filter(item=>'str' in item).filter(item=>item.str.trim());
    const start=textItems.findIndex(item=>item.str.trim()==='1.');
    const clause=textItems.slice(start,start+9);
    const parties=clause.filter(item=>/^PIHAK (?:PERTAMA|KEDUA)$/.test(item.str.trim()));
    assert.deepEqual(parties.map(item=>item.str.trim()),['PIHAK PERTAMA','PIHAK KEDUA','PIHAK KEDUA','PIHAK PERTAMA']);
    for(const item of parties)assert.match(page.commonObjs.get(item.fontName).name,/BoldItalic|BoldOblique/);
    for(const item of clause.slice(0,7))assert.equal(item.transform[5],clause[0].transform[5]);
  } finally {await pdfTask.destroy();}
  const sheet=XLSX.read(await renderExcel(sample,'stop')).Sheets['BA STOP'];
  const clause=Object.values(sheet).filter(cell=>typeof cell.v==='string'&&/^\s*(?:1\. PIHAK PERTAMA|PIHAK PERTAMA atas aktiva)/.test(cell.v));
  assert.equal(clause.length,2);
  const formatted=clause.map(cell=>cell.h).join('');
  assert.deepEqual([...formatted.matchAll(/<b><i>(PIHAK (?:PERTAMA|KEDUA))/g)].map(match=>match[1]),
    ['PIHAK PERTAMA','PIHAK KEDUA','PIHAK KEDUA','PIHAK PERTAMA']);
});

test('CIRI FIX resolves source rows and publishes the two mapped letters',async()=>{
  const setup=await request('/auth/setup','POST',{name:'Operator CIRI UJI',email:'ciri@test.invalid',password:'temporary-test-password'});
  cookie=setup.headers.get('set-cookie')!.split(';')[0];
  const form=new FormData();
  form.append('file',new Blob([workbook()]),'Format Cirebon UJI.xlsx');
  const inspection=await(await request('/imports/inspect','POST',form)).json() as any;
  const sheet=inspection.sheets.find((s:any)=>s.name===inspection.suggestedSheet);
  assert.equal(sheet.name,'WO UJI');
  assert.equal(sheet.headerRow,2);
  assert.deepEqual([sheet.mapping.sequence,sheet.mapping.startDate,sheet.mapping.vendor,sheet.mapping.makerName,sheet.mapping.party1Name,sheet.mapping.party2Name],['A','H','G','O','P','Q']);
  const imported=await(await request('/imports','POST',{uploadId:inspection.id,sheet:sheet.name,headerRow:sheet.headerRow,mapping:sheet.mapping})).json() as any;
  assert.equal(imported.count,4);
  assert.match(imported.warnings[0],/Baris 5.*sheet detail/);
  const [first,second,ambiguous]=records();
  const {profile,templates:selectedTemplates}=snapshot(first,'paket');
  const needsStatusReview=(energization:string,selected=selectedTemplates)=>validate({...first,raw:{...first.raw,energization}},{profile,templates:selected,duplicate:false,mode:'paket'}).some(i=>i.code==='V-07');
  assert.equal(needsStatusReview('SELESAI DAN NYALA (kabel jur pakai TIC)'),false);
  assert.equal(needsStatusReview('SELESAI DAN NYALA (kabel jur pakai TIC; trafo belum)'),true);
  assert.equal(needsStatusReview('SELESAI DAN NYALA (Trafo belum)'),true);
  assert.equal(needsStatusReview('SELESAI DAN NYALA (tambahan jaringan 1 gwg)'),true);
  assert.equal(needsStatusReview('SELESAI DAN NYALA (kabel jur pakai TIC)',templates()),true);
  const capacity=(w:typeof first)=>w.assets.find(asset=>asset.type==='Gardu Cantol')?.transformers?.[0]?.capacity;
  assert.deepEqual([capacity(first),capacity(second),capacity(ambiguous)],[160,50,undefined]);
  assert.deepEqual(templates().map(t=>t.id),['default-pt','default-stop']);
  assert.deepEqual(first.templateSelection,CIRI_TEMPLATE_IDS);
  assert.equal(first.supplement.datePT,'2026-02-01');
  assert.equal(first.supplement.dateSTOP,first.supplement.datePT);
  assert.equal(first.supplement.numberPT,'008.BA.STOP/ULP-CIKO/II/2026');
  assert.equal(first.supplement.numberSTOP,first.supplement.numberPT);
  assert.deepEqual([first.supplement.makerName,first.supplement.party1Name,first.supplement.party2Name],['PEMBUAT UJI','MANAJER UNIT UJI','ASMAN UJI']);
  assert.deepEqual([second.supplement.makerName,second.supplement.party1Name,second.supplement.party2Name],['','','']);
  assert.equal(second.supplementSources?.party1Name?.label,'Kolom Excel berisi jabatan');
  await request(`/records/${first.id}`,'PATCH',{revision:first.revision,supplement:{datePT:'2026-02-02'}},400);
  await request(`/records/${first.id}`,'PATCH',{revision:first.revision,noInstalledAssets:true},400);

  const {makerName,party1Name,party2Name}=first.supplement;
  const view=await(await request(`/records/${first.id}`,'PATCH',{revision:first.revision,assetsConfirmed:true,supplement:{makerName,party1Name,party2Name}})).json() as WorkView;
  assert.deepEqual(view.issues.map(i=>i.code),['V-05']);
  const short=await(await request(`/records/${first.id}/review`,'POST',{revision:view.revision,mode:'paket',code:'V-05',field:'wo',reason:' 12345678901234 '},400)).json() as {error:string};
  assert.match(short.error,/minimal 15 karakter/);
  const reviewed=await(await request(`/records/${first.id}/review`,'POST',{revision:view.revision,mode:'paket',code:'V-05',field:'wo',reason:'Dua pekerjaan terpisah pada baris Excel.'})).json() as WorkView;
  await request(`/records/${first.id}/submit`,'POST',{revision:reviewed.revision,mode:'paket'});
  await request(`/records/${first.id}/approve`,'POST',{revision:reviewed.revision,mode:'paket'});
  const approved=getWork(first.id)!;
  assert.deepEqual(approved.volumeSources?.SUTR,{quantity:0.23456789,unit:'KMS',display:'0,234568'});
  db.prepare("UPDATE records SET data=json_remove(data,'$.volumeSources') WHERE id=?").run(first.id);
  recoverVolumeSources();
  assert.deepEqual(getWork(first.id),approved);
  const preview=await pdfItems(await(await request(`/records/${first.id}/preview?kind=stop`)).arrayBuffer());
  assert.match(preview.map(item=>item.text).join(' '),/0,235\s+KMS/);
  const oldDocument=snapshot(approved,'stop');
  const oldPDF=await pdfItems(await renderPDF({...oldDocument,profile:oldDocument.profile!,volumeFormat:'source'},'stop',true));
  assert.match(oldPDF.map(item=>item.text).join(' '),/0,234568\s+KMS/);
  const corrected={...approved,assets:approved.assets.map(asset=>asset.type==='SUTR'?{...asset,quantity:0.3456789}:asset)};
  const correctedDocument=snapshot(corrected,'stop');
  const correctedPDF=await pdfItems(await renderPDF({...correctedDocument,profile:correctedDocument.profile!},'stop',true));
  assert.match(correctedPDF.map(item=>item.text).join(' '),/0,346\s+KMS/);
  let job=await(await request('/jobs','POST',{ids:[first.id],mode:'paket'})).json() as any;
  for(let i=0;i<50&&['queued','running'].includes(job.status);i++){
    await new Promise(done=>setTimeout(done,100));
    job=await(await request('/jobs/'+job.id)).json();
  }
  assert.equal(job.status,'succeeded');
  assert.equal(job.items[0].snapshot.volumeFormat,'three-decimals');
  const pdfs=job.artifacts.filter((artifact:any)=>artifact.format==='pdf');
  assert.equal(pdfs.length,2);
  for(const artifact of pdfs){
    const items=await pdfItems(await(await request('/files/'+artifact.id)).arrayBuffer());
    const text=items.map(item=>item.text).join(' ');
    assert.deepEqual(items.map(item=>item.text.trim()).filter(Boolean).slice(0,3),[
      'PT. PLN (PERSERO)','DISTRIBUSI JAWA BARAT','UP3 CIREBON - ULP CIREBON KOTA',
    ]);
    assert.match(text,/PT\. PLN \(Persero\)/);
    assert.match(text,/Minggu, tanggal satu bulan Februari/);
    assert.match(text,/008\.BA\.STOP\/ULP-CIKO\/II\/2026/);
    assert.match(text,/Pelaksana\s*:\s*PT VENDOR UJI/);
    const vendor=items.find(item=>item.text.trim()==='Pelaksana')!;
    const above=items.find(item=>item.text.trim()===(artifact.kind==='pt'?'BOX APP 3 FASA':'S U T R'))!;
    assert(Math.abs(vendor.x-above.x)<0.1);
    if(artifact.kind==='stop'){
      const letterhead=items.find(item=>item.text==='UP3 CIREBON - ULP CIREBON KOTA')!;
      const title=items.find(item=>/^BERITA\s+ACARA SERAH TERIMA/.test(item.text))!;
      const subtitle=items.find(item=>item.text.replace(/\s/g,'')==='(STOP)')!;
      const number=items.find(item=>/^No\.\s*:/.test(item.text))!;
      const titleLineHeight=title.y-subtitle.y;
      assert(titleLineHeight>0&&titleLineHeight<18);
      assert(letterhead.y-title.y-titleLineHeight>=8);
      assert(subtitle.y-number.y-titleLineHeight>=8);
      const boxes=items.filter(item=>/^BOX APP 3 FASA(?:\s*:|$)/.test(item.text.trim()));
      assert.equal(boxes.length,1);
      const box=boxes[0];
      assert(Math.abs(box.x-above.x)<0.1&&box.y<above.y&&box.y>vendor.y);
      const line=items.filter(item=>Math.abs(item.y-box.y)<0.1).map(item=>item.text.trim()).filter(Boolean).join(' ');
      assert.match(line,/^BOX APP 3 FASA\s*:\s*1 SET$/);
      const cells=getTemplateById(CIRI_TEMPLATE_IDS.stop)!.layout!.rows.flatMap(row=>row.cells);
      const positions=(ids:string[])=>ids.map(id=>cells.find(cell=>cell.id===id)!.x);
      assert.deepEqual(positions(['box-app-name','box-app-separator','box-app-quantity']),positions(['A87','E87','F87']));
    }
    assert.match(text,/160\s*kVA/);
    assert.match(text,/0,235\s+KMS/);
    assert.doesNotMatch(text,/Kantor PT|BACA KOLOM|format isinya|Sukabumi|belum diisi|belum diverifikasi/i);
  }
  const spreadsheets=job.artifacts.filter((artifact:any)=>artifact.format==='xlsx');
  assert.equal(spreadsheets.length,1);
  const response=await request('/files/'+spreadsheets[0].id);
  assert.match(response.headers.get('content-type')!,/spreadsheetml.sheet/);
  const excel=XLSX.read(await response.arrayBuffer(),{cellNF:true});
  assert.deepEqual(excel.SheetNames,['BA PT','BA STOP']);
  for(const [index,name] of excel.SheetNames.entries()){
    const sheet=excel.Sheets[name];
    const rows=XLSX.utils.sheet_to_json<(string|number)[]>(sheet,{header:1});
    const values=rows.flat();
    assert(values.some(value=>String(value).includes(first.supplement.numberPT)));
    assert(values.includes('PT VENDOR UJI'));
    assert(values.some(value=>String(value).includes(index===0?'PEMBUAT UJI':'MANAJER UNIT UJI')));
    assert(!values.some(value=>/\{\{|BACA KOLOM|belum diverifikasi/i.test(String(value))));
    assert(sheet['!merges']!.length>0);
    assert.equal(excel.Workbook?.Names?.[index]?.Name,'_xlnm.Print_Area');
    const gardu=rows.find(row=>row.some(value=>/Gardu Cantol/i.test(String(value))))!;
    assert.match(gardu.join(' '),/1\s+.*160/);
    if(index===0){
      assert(gardu.includes(1));
      assert(rows.find(row=>row.some(value=>String(value).trim()==='S U T R'))!.includes(0.23456789));
      const numericVolume=Object.values(sheet).find(cell=>cell?.t==='n'&&cell.v===0.23456789);
      assert.equal(numericVolume?.z,'0.000');
      assert.equal(numericVolume?.w,'0.235');
    }
  }
  for(const [mode,name] of [['pt','BA PT'],['stop','BA STOP']] as const){
    assert.deepEqual(XLSX.read(await renderExcel(job.items[0].snapshot,mode)).SheetNames,[name]);
  }
  assert.throws(()=>checkSequenceClaims([first],['pt','stop']),/Nomor urut 8.*sudah digunakan/);

  const bulk={ids:[second.id,ambiguous.id],revisions:{[second.id]:second.revision,[ambiguous.id]:ambiguous.revision},assetsConfirmed:true,supplement:{}};
  const incomplete=await(await request('/records/bulk','POST',bulk,400)).json() as {error:string};
  assert.match(incomplete.error,/WO-BEDA.*baris 5.*kapasitas trafo/);
  assert(records().filter(w=>bulk.ids.includes(w.id)).every(w=>!w.assetsConfirmed));
  await request('/records/bulk','POST',{...bulk,ids:[second.id]});
  const workspace=await(await request('/workspace')).json() as {records:WorkView[]};
  const confirmed=workspace.records.find(w=>w.id===second.id)!;
  assert(confirmed.assetsConfirmed);
  assert(!workspace.records.find(w=>w.id===ambiguous.id)!.assetsConfirmed);
  assert.deepEqual(confirmed.issues.map(i=>i.field),['wo']);
  const snapshotForPdf=snapshot(confirmed,'paket');
  const source={...snapshotForPdf,profile:snapshotForPdf.profile!};
  const {items:pt,lines:ptLines}=await pdfLayout(await renderPDF(source,'pt'),true);
  const tl=pt.filter(item=>item.text.trim()==='TL Teknik');
  assert.equal(tl.length,2);
  const organization=pt.find(item=>/^Pada PT\. PLN/.test(item.text))!;
  const unit=pt.find(item=>/^UP3 Cirebon - ULP CIREBON KOTA$/i.test(item.text)&&item.y<organization.y)!;
  assert(tl[0].x<organization.x&&Math.abs(tl[0].y-organization.y)<1);
  assert.equal(organization.x,unit.x);
  const number=pt.find(item=>/^No\./.test(item.text))!;
  const date=pt.find(item=>/^Pada hari ini/.test(item.text))!;
  const vendor=pt.find(item=>item.text.trim()==='Pelaksana')!;
  const closing=pt.find(item=>/^Demikian\b/.test(item.text))!;
  assert(number.y-date.y<24&&vendor.y-closing.y<24);
  assert.deepEqual(ptLines.map(line=>line.width),[96]);
  const maker=pt.find(item=>item.text.trim()==='Yang membuat')!;
  assert(unit.y>maker.y&&maker.y>ptLines[0].y&&ptLines[0].y>tl[1].y);
  const {items:stop,lines:stopLines}=await pdfLayout(await renderPDF(source,'stop'),true);
  assert.deepEqual(stopLines.map(line=>line.width),[96,96]);
  assert.doesNotMatch(stop.map(item=>item.text).join(' '),/I\.\s*Manajer|II\.\s*Asman/i);
  const supplement={...source.work.supplement,makerName:'Dewi Lestari',party1Name:'Eka',party2Name:'Nadia Rahmawati Hasan'};
  const filled={...source,work:{...source.work,supplement}};
  for(const [kind,names] of [['pt',[supplement.makerName]],['stop',[supplement.party1Name,supplement.party2Name]]] as const){
    const {items,lines}=await pdfLayout(await renderPDF(filled,kind),true);
    assert.deepEqual(lines.map(line=>[line.width,line.weight]),names.map(()=>[96,0.85]));
    names.forEach((name,index)=>{
      const signature=items.findLast(item=>item.text.includes(name))!;
      const gap=signature.y-lines[index].y;
      assert(gap>=4&&gap<=8);
    });
  }
});

test('CIRI FIX prioritizes same-row transformers, supplements missing detail and exposes ambiguous allocations',async()=>{
  const book=XLSX.utils.book_new();
  const headers=['NO','ULP','NO WO','NAMA PELANGGAN DARI RAB','PEKERJAAN','NO SPK (HANYA ANGKA)','VENDOR','TANGGAL','SUTR','SUTM','CANTOL','PORTAL','TEMBOK','TL TEKNIK','MANAJER ULP','ASMAN JARINGAN','NYALA','TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250'];
  const examples=[
    {wo:'GARDU-UTAMA',gardu:[1,'-','-'],main:['-',1,'-','-'],detail:[1,'-','-','-']},
    {wo:'GARDU-DETAIL',gardu:['-',1,'-'],main:['-','-','-','-'],detail:['-','-','-',1]},
    {wo:'GARDU-PELENGKAP',gardu:[2,'-','-'],main:[1,'-','-','-'],detail:[1,1,'-','-']},
    {wo:'GARDU-CAMPUR-JELAS',gardu:[1,1,'-'],main:['-',1,'-',1],detail:['-','-','-','-']},
    {wo:'GARDU-CAMPUR-RAGU',gardu:[1,1,'-'],main:['-',2,'-','-'],detail:['-',1,'-',1]},
    {wo:'TRAFO-SAJA',gardu:['-','-','-'],main:[1,'-','-','-'],detail:['-','-','-','-']},
  ];
  const main=examples.map(({wo,gardu,main},index)=>[101+index,'CIREBON KOTA',wo,'PELANGGAN GARDU','RINCIAN GARDU','123','VENDOR UJI',46060,0,0,...gardu,'TL Teknik','Manajer ULP','Asman Jaringan UP3 Cirebon','SELESAI DAN NYALA',...main]);
  const detail=examples.map(({wo,detail})=>[wo,'CIREBON KOTA','123','PELANGGAN GARDU','RINCIAN GARDU',...detail]);
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([headers,...main]),'Pekerjaan');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['NO WO','ULP','NO SPK (HANYA ANGKA)','NAMA PELANGGAN DARI RAB','PEKERJAAN','TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250'],...detail]),'Detail trafo');
  const form=new FormData();
  form.append('file',new Blob([new Uint8Array(XLSX.write(book,{bookType:'xlsx',type:'buffer'}))]),'Gardu satu baris.xlsx');
  const scan=await(await request('/imports/inspect','POST',form)).json() as any;
  const sheet=scan.sheets.find((s:any)=>s.name==='Pekerjaan');
  const result=await(await request('/imports','POST',{uploadId:scan.id,sheet:sheet.name,headerRow:sheet.headerRow,mapping:sheet.mapping})).json() as any;
  assert.equal(result.warnings.length,2);
  const ws=await(await request('/workspace')).json() as {records:WorkView[]};
  const work=(wo:string)=>ws.records.find(record=>record.batchId===result.id&&record.raw.wo===wo)!;
  const primary=work('GARDU-UTAMA'),fallback=work('GARDU-DETAIL'),combined=work('GARDU-PELENGKAP');
  const capacity=(record:WorkView,type:string)=>record.assets.find(asset=>asset.type===type)?.transformers?.map(t=>[t.quantity,t.capacity]);
  assert.deepEqual([primary.garduImport?.source,fallback.garduImport?.source,combined.garduImport?.source],['main','detail','combined']);
  assert.deepEqual(capacity(primary,'Gardu Cantol'),[[1,100]]);
  assert.deepEqual(capacity(fallback,'Gardu Portal'),[[1,250]]);
  assert.deepEqual(capacity(combined,'Gardu Cantol'),[[1,50],[1,100]]);
  assert(combined.issues.every(issue=>issue.code!=='V-09'&&issue.code!=='V-14'));
  const clear=work('GARDU-CAMPUR-JELAS'),ambiguous=work('GARDU-CAMPUR-RAGU');
  assert.deepEqual([capacity(clear,'Gardu Cantol'),capacity(clear,'Gardu Portal')],[[[1,100]],[[1,250]]]);
  assert.equal(capacity(ambiguous,'Gardu Cantol'),undefined);
  assert.equal(capacity(ambiguous,'Gardu Portal'),undefined);
  const issue=ambiguous.issues.find(item=>item.code==='V-18')!;
  assert.equal(issueGroup(issue),'assets');
  const guidance=correctionGuidance(ambiguous,issue,'paket',sheet.mapping);
  assert(guidance.details.some(item=>item.label.includes('Pekerjaan!S6')&&item.value==='2 unit'));
  assert.match(guidance.instruction,/tab Aktiva/);
  assert(work('TRAFO-SAJA').issues.some(issue=>issue.code==='V-18'));

  const restore=db.prepare('UPDATE records SET data=? WHERE id=?');
  for(const [record,confirmed] of [[primary,true],[combined,false]] as const){
    const saved=getWork(record.id)!;
    delete saved.garduImport;
    saved.assetsConfirmed=confirmed;
    saved.assets.find(asset=>asset.type==='Gardu Cantol')!.transformers=confirmed?[{capacity:50,quantity:1}]:undefined;
    restore.run(JSON.stringify(saved),saved.id);
  }
  recoverCiriGardu();
  const preserved=getWork(primary.id)!,recovered=getWork(combined.id)!;
  assert(preserved.assetsConfirmed&&preserved.garduImport?.issue);
  assert.deepEqual(preserved.assets.find(asset=>asset.type==='Gardu Cantol')!.transformers,[{capacity:50,quantity:1}]);
  assert.deepEqual(recovered.assets.find(asset=>asset.type==='Gardu Cantol')!.transformers,[{quantity:1,capacity:50},{quantity:1,capacity:100}]);
  recoverCiriGardu();
  assert.deepEqual(getWork(primary.id),preserved);
  assert.deepEqual(getWork(combined.id),recovered);
});

test('CIRI FIX can publish both letters with blank signer names and a confirmed absence of assets',async()=>{
  const work=records().find(w=>w.raw.wo==='WO-KOSONG')!;
  const before=await(await request(`/records/${work.id}`,'PATCH',{revision:work.revision,assetsConfirmed:true})).json() as WorkView;
  assert(before.issues.some(issue=>issue.field==='assetVolume'));
  const after=await(await request(`/records/${work.id}`,'PATCH',{revision:before.revision,noInstalledAssets:true})).json() as WorkView;
  assert.deepEqual([after.supplement.makerName,after.supplement.party1Name,after.supplement.party2Name],['','','']);
  assert.equal(after.noInstalledAssets,true);
  assert.equal(after.assetsConfirmed,true);
  assert.equal(after.status,'ready');
  assert.equal(after.issues.length,0);
  const audit=db.prepare("SELECT detail FROM audit WHERE action='record.updated' AND target=? ORDER BY rowid DESC LIMIT 1").get(work.id) as {detail:string};
  assert.equal(JSON.parse(audit.detail).noInstalledAssets,true);
  await request(`/records/${work.id}/submit`,'POST',{revision:after.revision,mode:'paket'});
  await request(`/records/${work.id}/approve`,'POST',{revision:after.revision,mode:'paket'});
  let job=await(await request('/jobs','POST',{ids:[work.id],mode:'paket'})).json();
  for(let i=0;i<50&&['queued','running'].includes(job.status);i++){
    await new Promise(done=>setTimeout(done,100));
    job=await(await request('/jobs/'+job.id)).json();
  }
  assert.equal(job.status,'succeeded');
  for(const kind of ['pt','stop'] as const){
    const artifact=job.artifacts.find((file:{kind:string;format:string})=>file.kind===kind&&file.format==='pdf');
    const {items,lines}=await pdfLayout(await(await request('/files/'+artifact.id)).arrayBuffer(),true);
    const text=items.map(item=>item.text).join(' ');
    assert.match(text,/Tidak ada aktiva terpasang\./);
    assert.doesNotMatch(text,/belum diverifikasi|belum diisi/);
    assert.equal(lines.length,kind==='pt'?1:2);
  }
  const excel=job.artifacts.find((file:{format:string})=>file.format==='xlsx');
  const workbook=XLSX.read(await(await request('/files/'+excel.id)).arrayBuffer());
  assert.deepEqual(workbook.SheetNames,['BA PT','BA STOP']);
  for(const sheet of Object.values(workbook.Sheets))assert(Object.values(sheet).some(cell=>typeof cell.v==='string'&&/^\(_+\)$/.test(cell.v)));
  const assets=after.assets.map(a=>a.type==='SUTR'?{...a,state:'present',quantity:0.1}:a);
  const corrected=await(await request(`/records/${work.id}`,'PATCH',{revision:after.revision,assets})).json() as WorkView;
  assert.equal(corrected.noInstalledAssets,undefined);
  assert.equal(corrected.assetsConfirmed,false);
});

test('startup updates built-in layouts and cleans existing imported titles while preserving entered names',()=>{
  const [,work]=records();
  const template=getTemplateById(CIRI_TEMPLATE_IDS.pt)!;
  const previous=structuredClone(template);
  previous.layout!.sourceHash='a'.repeat(64);
  previous.layout!.rows.flatMap(r=>r.cells).find(c=>c.id==='A30')!.text=' PELAKSANA (VENDOR)';
  db.prepare('UPDATE template_library SET data=? WHERE id=?').run(JSON.stringify(previous),previous.id!);
  const legacy={...structuredClone(template),id:'cirebon-layout-migration',title:'BA Pemasukan Uji',version:1,approvedAt:'2026-01-01T00:00:00Z'};
  const oldLayout=legacy.layout!;
  oldLayout.format='excel';
  oldLayout.rows[13].cells=[{...oldLayout.rows[13].cells[0],width:1,text:'dari {{perusahaan}} {{unit_induk}}, {{up3}} - ULP {{ulp}},'}];
  oldLayout.rows[14].cells=[];
  oldLayout.rows[16].cells[0].text='Redaksi pekerjaan telah disesuaikan';
  saveTemplate(legacy);
  work.supplement.party1Name=work.supplement.party1Title;
  work.supplement.party2Name='NAMA YANG SUDAH DIPERBAIKI';
  work.supplementSources!.party2Name={value:work.supplement.party2Title,kind:'excel',label:'Excel: Q4'};
  db.prepare('UPDATE records SET data=? WHERE id=?').run(JSON.stringify(work),work.id);
  execFileSync(process.execPath,['--input-type=module','-e',"const {db}=await import('./server/store.ts'); db.close();"]);
  const updated=getTemplateById(CIRI_TEMPLATE_IDS.pt)!;
  assert.equal(updated.version,template.version+1);
  assert.deepEqual(updated.layout,template.layout);
  const updatedUpload=getTemplateById(legacy.id)!;
  assert(updatedUpload.version>legacy.version);
  assert.deepEqual(updatedUpload.layout!.rows.slice(13,15),template.layout!.rows.slice(13,15));
  assert.equal(updatedUpload.layout!.rows[16].cells[0].text,'Redaksi pekerjaan telah disesuaikan');
  assert.equal(updatedUpload.title,legacy.title);
  execFileSync(process.execPath,['--input-type=module','-e',"const {db}=await import('./server/store.ts'); db.close();"]);
  assert.deepEqual(getTemplateById(legacy.id),updatedUpload);
  const migrated=records().find(record=>record.id===work.id)!;
  assert.equal(migrated.revision,work.revision+1);
  assert.equal(migrated.supplement.party1Name,'');
  assert.equal(migrated.supplement.party2Name,'NAMA YANG SUDAH DIPERBAIKI');
  assert.equal(migrated.supplementSources?.party2Name?.value,'');
});

const actual=new URL('../../WO 2026-fix.xlsx',import.meta.url);
test('the supplied WO workbook fills 346 rows and both CIRI FIX layouts fit real data',{skip:!existsSync(actual)},async()=>{
  const bytes=readFileSync(actual),inspection=inspectBook(bytes),sheet=inspection.sheets.find(s=>s.name===inspection.suggestedSheet)!;
  assert.equal(sheet.name,'Sheet1 (2)');
  assert.equal(sheet.headerRow,4);
  const imported=commitImport({id:'ciri-test',name:'UJI',email:'ciri@test.invalid',roles:['operator'],units:['*']},bytes,'WO 2026-fix.xlsx',sheet.name,sheet.mapping,sheet.headerRow);
  assert.equal(imported.count,346);
  assert.deepEqual(imported.warnings,[]);
  const works=records().filter(w=>w.batchId===imported.id);
  assert.equal(new Set(works.map(w=>w.supplement.numberPT)).size,346);
  assert(works.every(w=>w.supplement.datePT===w.raw.startDate&&w.supplement.datePT===w.supplement.dateSTOP&&w.supplement.numberPT===w.supplement.numberSTOP));
  assert(works.every(w=>!w.supplement.makerName&&!w.supplement.party1Name&&!w.supplement.party2Name));
  assert.equal(works.filter(w=>w.assets.some(a=>a.transformers?.length)).length,91);
  const volumeExample=works.find(work=>work.raw.wo==='260027')!;
  assert.deepEqual(volumeExample.volumeSources?.SUTR,{quantity:0.552825,unit:'KMS',display:'0,552825'});
  const guides=(work:typeof works[number])=>{
    const {profile,templates}=snapshot(work,'paket');
    const issues=validate(work,{profile,templates,duplicate:false,mode:'paket'});
    const view:WorkView={...work,issues,profile,status:'review'};
    return issues.map(issue=>({issue,...correctionGuidance(view,issue,'paket',sheet.mapping)}));
  };
  const transformerWork=works.find(work=>work.raw.wo==='260054')!;
  const transformerGuide=guides(transformerWork).find(guide=>guide.issue.code==='V-07')!;
  assert.match(transformerGuide.instruction,/pemasangan trafo/);
  assert.deepEqual(transformerGuide.details,[
    {label:`NYALA · ${sheet.mapping.energization}${transformerWork.sourceRow}`,value:String(transformerWork.raw.energization)},
    {label:'Trafo di Aktiva',value:'1 × 100 kVA'},
  ]);
  const partial=guides(works.find(work=>work.raw.wo==='260124')!).find(guide=>guide.issue.code==='V-07')!;
  assert.match(partial.instruction,/bagian yang sudah bertegangan/);
  const empty=guides(works.find(work=>work.raw.wo==='260214')!).find(guide=>guide.issue.field==='assetVolume')!;
  assert.match(empty.instruction,/pernyataan tidak ada aktiva terpasang/);
  const wrongNumber={...transformerWork,supplement:{...transformerWork.supplement,numberPT:'NOMOR YANG KELIRU'}};
  const numberGuide=guides(wrongNumber).find(guide=>guide.issue.code==='V-17'&&guide.issue.field==='numberPT')!;
  assert(numberGuide.details.some(detail=>detail.label==='Nomor BA menurut Excel'&&detail.value===transformerWork.supplement.numberPT));
  const printable=works.filter(w=>w.assets.some(a=>a.state==='present'&&(a.quantity??0)>0));
  const samples=[printable[0],...printable.filter(w=>w.sourceRow===39),...[...printable].sort((a,b)=>String(b.raw.description).length-String(a.raw.description).length).slice(0,4)];
  for(const work of new Set(samples)){
    const source={...snapshot(work,'paket'),work:{...work,assetsConfirmed:true}};
    for(const kind of ['pt','stop'] as const)await renderPDF({...source,profile:source.profile!},kind,true);
  }
});

test('template drafts reopen with their saved name and printed heading, and only activation applies them',async()=>{
  const path='/template-library/'+CIRI_TEMPLATE_IDS.pt;
  const active=await(await request(path+'/editor')).json() as Template;
  const layout=structuredClone(active.layout!);
  const heading=printedTitleCell(layout)!;
  const originalTitle=heading.text;
  const base={kind:'pt',title:'DRAF NAMA AWAL',layout,templateId:active.id,expectedTemplateVersion:active.version};
  const save=async(url:string,method:string,body:object)=>await(await request(url,method,body)).json() as {id:string;hash:string;baseVersion:number};
  const draft=await save('/template-drafts','POST',base);
  const second=await save('/template-drafts','POST',{...base,title:'DRAF ALTERNATIF'});
  const draftPath='/template-drafts/'+draft.id;
  const title='PENGOPERASIAN UJI',printTitle='DOKUMEN PENGOPERASIAN UJI';
  layout.titleCellId=heading.id;heading.text=printTitle;
  const updated=await save(draftPath,'PUT',{...base,title,layout,expectedHash:draft.hash});
  assert.equal(updated.id,draft.id);
  const reopened=await(await request(draftPath)).json() as {template:Template};
  assert.equal(reopened.template.title,title);
  assert.equal(printedTitleCell(reopened.template.layout!)?.text,printTitle);
  const summaries=await(await request('/template-drafts')).json() as {id:string;title:string;basedOnVersion?:number}[];
  assert.deepEqual([summaries[0].id,summaries[0].title,summaries[0].basedOnVersion],[draft.id,title,active.version]);
  const stillActive=await(await request(path)).json() as Template;
  assert.equal(stillActive.title,active.title);
  assert.equal(printedTitleCell(stillActive.layout!)?.text,originalTitle);
  const beforeProof=await pdfItems(await(await request(draftPath+'/preview')).arrayBuffer());
  assert(beforeProof.some(item=>item.text===printTitle));
  const published=await(await request('/templates/pt/activate','POST',{draftId:updated.id,proofHash:updated.hash,baseVersion:updated.baseVersion,confirmed:true})).json() as Template;
  assert.equal(published.title,title);
  assert.equal(printedTitleCell(published.layout!)?.text,printTitle);
  const stalePath='/template-drafts/'+second.id;
  const stale=await save(stalePath,'PUT',{kind:'pt',title:'DRAF LAMA DISIMPAN',layout:active.layout,expectedHash:second.hash});
  const staleRead=await(await request(stalePath)).json() as {template:Template};
  assert.equal(staleRead.template.basedOnVersion,active.version);
  await request(stalePath+'/preview');
  await request('/templates/pt/activate','POST',{draftId:stale.id,proofHash:stale.hash,baseVersion:stale.baseVersion,confirmed:true},409);
  await request(stalePath,'DELETE',{expectedHash:stale.hash,confirmed:true});
  await request(stalePath,'GET',undefined,404);
  assert.equal((await(await request(path)).json() as Template).title,title);
});

test('CIRI FIX, REAL and other template variants share Excel dates and manual names',async()=>{
  if(!cookie){
    const setup=await request('/auth/setup','POST',{name:'Operator REAL UJI',email:'real@test.invalid',password:'temporary-test-password'});
    cookie=setup.headers.get('set-cookie')!.split(';')[0];
  }
  const book=XLSX.read(workbook(),{type:'buffer'});
  book.Props={Title:'Uji template REAL'};
  const bytes=XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer;
  const sheet=inspectBook(bytes).sheets.find(s=>s.name==='WO UJI')!;
  const user={id:'real-test',name:'UJI',email:'real@test.invalid',roles:['operator'] as const,units:['*']};
  const imported=commitImport({...user,roles:[...user.roles]},bytes,'REAL UJI.xlsx',sheet.name,sheet.mapping,sheet.headerRow);
  const [first,second]=records().filter(w=>w.batchId===imported.id);
  const {id:profileId,version,...profile}=snapshot(first,'paket').profile!;
  await request('/profiles/'+profileId,'PUT',{...profile,office:'KANTOR UJI',code:'CIKO',confirmed:true,unitsConfirmed:true,validFrom:'2026-03-01',validUntil:'2026-12-31',officials:[],expectedVersion:version});
  const pt={...getTemplateById(CIRI_TEMPLATE_IDS.pt)!,id:'real-test-pt',title:'BERITA ACARA PEMASUKAN TEGANGAN (REAL)'};
  const stop={...getTemplateById(CIRI_TEMPLATE_IDS.stop)!,id:'real-test-stop',title:'BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN (REAL)'};
  const genericStop=saveTemplate({...templates().find(t=>t.kind==='stop')!,id:'generic-test-stop',active:true});
  for(const template of [pt,stop])db.prepare('INSERT INTO template_library VALUES(?,?,?)').run(template.id,template.kind,JSON.stringify(template));
  const ids=[first.id,second.id];
  const revisions=()=>Object.fromEntries(ids.map(id=>[id,getWork(id)!.revision]));
  const view=async(id:string)=>((await(await request('/workspace')).json()).records as WorkView[]).find(w=>w.id===id)!;
  const select=async(selection:{pt:string;stop:string})=>request('/records/templates','POST',{ids,mode:'paket',selection,revisions:revisions()});
  await select({pt:pt.id,stop:genericStop.id});
  const mixed=await view(first.id);
  assert(!mixed.issues.some(i=>i.code==='V-12'));
  assert.equal(mixed.supplement.dateSTOP,'2026-02-01');
  await select({pt:pt.id,stop:stop.id});
  const initial=await view(first.id);
  assert.deepEqual([initial.supplement.datePT,initial.supplement.dateSTOP],['2026-02-01','2026-02-01']);
  for(const field of ['makerName','party1Name','party2Name'])assert(!initial.issues.some(i=>i.field===field));
  assert(!initial.issues.some(i=>i.code==='V-12'));
  await request('/records/'+first.id,'PATCH',{revision:initial.revision,supplement:{datePT:'2026-05-01'}},400);
  await request('/records/'+first.id,'PATCH',{revision:initial.revision,corrections:{startDate:'2026-05-01'},reason:'Tanggal impor uji'},400);
  await request('/records/'+first.id,'PATCH',{revision:initial.revision,supplement:{makerName:first.supplement.makerName}});
  const shared={ids,mode:'paket',revisions:revisions(),supplement:{party1Name:'NAMA PERTAMA UJI',party2Name:'NAMA KEDUA UJI'},fillEmptyOnly:true,fromProfiles:true};
  const plan=await(await request('/records/shared-data','POST',shared)).json();
  assert.equal(plan.count,2);
  assert.equal(plan.fieldCount,4);
  await request('/records/shared-data','POST',{...shared,apply:true,planHash:plan.planHash});
  const saved=await view(first.id);
  assert.deepEqual([saved.supplement.makerName,saved.supplement.party1Name,saved.supplement.party2Name],[first.supplement.makerName,'NAMA PERTAMA UJI','NAMA KEDUA UJI']);
  assert(!saved.issues.some(i=>i.code==='V-12'||i.code==='V-04'&&i.field.endsWith('Name')));
  assert.equal((await view(second.id)).supplement.dateSTOP,'2026-02-02');
  for(const [kind,name] of [['pt',first.supplement.makerName],['stop','NAMA PERTAMA UJI']]){
    const pdf=await request(`/records/${first.id}/preview?kind=${kind}`);
    const content=(await pdfItems(await pdf.arrayBuffer())).map(item=>item.text).join(' ');
    assert(content.includes(name));
    assert.match(content,/Februari/i);
  }
  saveTemplate({...pt,title:'BERITA ACARA HASIL EDIT UJI'});
  assert.equal((await view(first.id)).supplement.datePT,'2026-02-01');
  const latestProfile=snapshot(first,'paket').profile!;
  await request('/profiles/'+profileId,'PUT',{...profile,office:'KANTOR UJI',code:'CIKO',confirmed:true,unitsConfirmed:true,validFrom:'',validUntil:'',officials:[],expectedVersion:latestProfile.version});
  assert(!(await view(first.id)).issues.some(i=>i.code==='V-12'));
  await select({pt:pt.id,stop:genericStop.id});
  const switched=await view(first.id);
  assert(!switched.issues.some(i=>i.code==='V-12'));
  assert.equal(switched.supplement.party2Name,'NAMA KEDUA UJI');
  assert.equal(switched.supplement.dateSTOP,'2026-02-01');
});

test('BA STOP drafts can omit the printed ULP and still be activated',async()=>{
  if(!cookie){
    const setup=await request('/auth/setup','POST',{name:'Admin Template Uji',email:'template@test.invalid',password:'temporary-test-password'});
    cookie=setup.headers.get('set-cookie')!.split(';')[0];
  }
  const path='/template-library/'+CIRI_TEMPLATE_IDS.stop;
  const template=await(await request(path+'/editor')).json() as Template;
  const layout=template.layout!;
  for(const row of layout.rows)for(const cell of row.cells){
    cell.text=cell.text.replace(/ - ULP \{\{ulp\}\}/g,'');
  }
  const {id:templateId,kind,title,version:expectedTemplateVersion}=template;
  const {id:draftId,hash:proofHash,baseVersion,problems}=await(await request('/template-drafts','POST',{kind,title,layout,templateId,expectedTemplateVersion})).json();
  assert.deepEqual(problems,[]);
  const proof=await pdfItems(await(await request('/template-drafts/'+draftId+'/preview')).arrayBuffer());
  assert.equal(proof.filter(item=>item.text.trim())[2].text,'UP3 CIREBON');
  const active=await(await request('/templates/stop/activate','POST',{draftId,proofHash,baseVersion,confirmed:true})).json() as Template;
  assert.equal(active.id,templateId);
  assert(active.active);
  assert(active.version>expectedTemplateVersion);
  const live=await pdfItems(await(await request(path+'/preview')).arrayBuffer());
  assert.equal(live.filter(item=>item.text.trim())[2].text,'UP3 CIREBON');
});
