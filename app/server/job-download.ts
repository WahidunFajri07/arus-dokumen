import type {Kind,Mode,Work} from '../shared/domain.ts';
import {text,validDate} from '../shared/domain.ts';
import type {Job} from './jobs.ts';
import {db} from './store.ts';
import {sequenceFor} from './sequences.ts';

type ArchiveLayout='all'|'monthly';
type Artifact={record_id:string;kind:Mode;format:'pdf'|'xlsx';path:string};
const MONTHS=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

function filenamePart(value:unknown,fallback:string,maxBytes:number) {
  const safe=text(value).normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]+/gu,'-').replace(/^[. ]+|[. ]+$/g,'');
  let result='',bytes=0;
  for(const char of safe){
    bytes+=Buffer.byteLength(char);
    if(bytes>maxBytes)break;
    result+=char;
  }
  const part=result.replace(/[. ]+$/g,'')||fallback;
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)?'_'+part:part;
}

function archivedSourceFile(job:Job,work:Work) {
  if(job.sourceFiles?.[work.batchId])return job.sourceFiles[work.batchId];
  const batch=db.prepare('SELECT name FROM batches WHERE id=?').get(work.batchId) as {name:string}|undefined;
  if(batch)return batch.name;
  // Older jobs can outlive the import batch.
  const imported=db.prepare("SELECT json_extract(detail,'$.name') AS name FROM audit WHERE action='import.created' AND target=? ORDER BY rowid DESC LIMIT 1").get(work.batchId) as {name:string|null}|undefined;
  if(imported?.name)return imported.name;
  const uploads=db.prepare('SELECT DISTINCT name FROM uploads WHERE hash=? LIMIT 2').all(work.sourceHash) as {name:string}[];
  return uploads.length===1?uploads[0].name:undefined;
}

export function jobDownload(job:Job,layout:ArchiveLayout) {
  const successful=new Map(job.items.filter(item=>item.status==='succeeded').map(({snapshot})=>[snapshot.work.id,snapshot.work]));
  const sourceFiles=new Map<string,string|undefined>();
  const usedPaths=new Set<string>(),years=new Set<string>();
  const artifacts=db.prepare('SELECT record_id,kind,format,path FROM artifacts WHERE job_id=? ORDER BY rowid').all(job.id) as Artifact[];
  const files=artifacts.flatMap(artifact=>{
    const work=successful.get(artifact.record_id);
    if(!work)return [];
    if(!sourceFiles.has(work.batchId))sourceFiles.set(work.batchId,archivedSourceFile(job,work));
    const kind:Kind=artifact.kind==='stop'?'stop':'pt';
    const {datePT,dateSTOP,numberPT,numberSTOP}=work.supplement;
    const originalDate=text((work.sourceRaw??work.raw).startDate);
    const date=(kind==='pt'?[datePT,dateSTOP,originalDate]:[dateSTOP,datePT,originalDate]).find(validDate);
    const year=date?.slice(0,4);
    if(year)years.add(year);
    const month=year&&date?`${MONTHS[Number(date.slice(5,7))-1]}-${year}`:'Tanpa tanggal';
    const number=text(kind==='pt'?numberPT:numberSTOP);
    const sequence=sequenceFor(work,kind,number);
    const prefix=filenamePart(sequence??number.replace(/^0+(?=\d+$)/,''),'BA',36);
    const wo=filenamePart(work.raw.wo,'Tanpa WO',40);
    const customer=filenamePart(work.raw.customer,'Tanpa nama pelanggan',110);
    const stem=`${prefix}.${wo}_${customer}_${month}`;
    const folder=artifact.format==='xlsx'?'Excel':`PDF/${kind==='pt'?'Pemasukan Tegangan':'BA STOP'}`;
    const entry=`${layout==='monthly'?month+'/':''}${folder}/${stem}`;
    let name=`${entry}.${artifact.format}`;
    for(let index=2;usedPaths.has(name.toLowerCase());index++)name=`${entry}_${index}.${artifact.format}`;
    usedPaths.add(name.toLowerCase());
    return [{name,path:artifact.path}];
  });
  const names=new Set(sourceFiles.values());
  const source=names.size>1?'Gabungan':filenamePart([...names][0]?.replace(/\.xlsx?$/i,''),'Dokumen',155);
  const sortedYears=[...years].sort();
  const span=sortedYears.length>1?`${sortedYears[0]}-${sortedYears.at(-1)}`:sortedYears[0]??job.created.slice(0,4);
  return {name:`BA_${source}_${span}.zip`,files};
}
