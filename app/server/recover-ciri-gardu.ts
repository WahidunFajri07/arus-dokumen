import {CIRI_FIX} from '../shared/ciri-fix.ts';
import type {Asset,Work} from '../shared/domain.ts';
import {ciriDetails,ciriInput,resolveCiriGardu} from './ciri-workbook.ts';
import {inspectSheet,readStoredWorkbook} from './importer.ts';
import {db,getWork,records,saveWork,transaction} from './store.ts';

const capacities=(items:Asset['transformers']=[])=>{
  const totals=new Map<number,number>();
  for(const {capacity,quantity} of items)totals.set(capacity,(totals.get(capacity)??0)+quantity);
  return totals;
};
function sameAllocation(a:Asset['transformers'],b:Asset['transformers']) {
  const left=capacities(a),right=capacities(b);
  return left.size===right.size&&[...left].every(([capacity,quantity])=>right.get(capacity)===quantity);
}
const description=(items:Asset['transformers'])=>items?.map(t=>`${t.quantity} × ${t.capacity} kVA`).join(', ')||'Belum ada rincian';

export function recoverCiriGardu() {
  const locked=new Set((db.prepare('SELECT record_id FROM reservations UNION SELECT record_id FROM artifacts').all() as {record_id:string}[]).map(row=>row.record_id));
  const batches=new Map<string,string[]>();
  for(const work of records()){
    if(work.sourceFormat!==CIRI_FIX||work.garduImport||locked.has(work.id))continue;
    const ids=batches.get(work.batchId);
    if(ids)ids.push(work.id);else batches.set(work.batchId,[work.id]);
  }
  const findBatch=db.prepare('SELECT hash,sheet FROM batches WHERE id=?');
  const isLocked=db.prepare('SELECT 1 FROM reservations WHERE record_id=? UNION ALL SELECT 1 FROM artifacts WHERE record_id=? LIMIT 1');
  for(const [batchId,ids] of batches){
    const batch=findBatch.get(batchId) as {hash:string;sheet:string}|undefined;
    if(!batch)continue;
    const book=readStoredWorkbook(batch.hash),sheet=book?.Sheets[batch.sheet];
    if(!book||!sheet)continue;
    const input=ciriInput(inspectSheet(book,batch.sheet).headers);
    if(!input)continue;
    const detail=ciriDetails(book,batch.sheet);
    transaction(()=>{
      for(const id of ids){
        const work=getWork(id);
        if(!work||work.garduImport||work.sourceHash!==batch.hash||work.sourceSheet!==batch.sheet||isLocked.get(id,id))continue;
        restoreWorkAllocation(work,resolveCiriGardu(work,sheet,input.columns,detail));
        saveWork(work);
      }
    });
  }
}

function restoreWorkAllocation(work:Work,allocation:ReturnType<typeof resolveCiriGardu>) {
  const conflicts:NonNullable<NonNullable<Work['garduImport']>['issue']>['details']=[];
  let changed=false;
  for(const {type,quantity} of allocation.gardu){
    const suggested=allocation.assignments[type],asset=work.assets.find(item=>item.type===type);
    if(!suggested)continue;
    const sameGardu=asset?.state==='present'&&asset.quantity===quantity&&asset.unit==='SET';
    if(sameGardu&&sameAllocation(asset.transformers,suggested))continue;
    if(sameGardu&&!work.assetsConfirmed&&(!asset.transformers?.length||sameAllocation(asset.transformers,allocation.previous[type]))){
      asset.transformers=suggested;
      changed=true;
      continue;
    }
    conflicts.push({label:`${type} · usulan sumber`,value:`${quantity} SET / ${description(suggested)}`},
      {label:`${type} · tersimpan`,value:asset?.state==='present'?`${asset.quantity??'-'} ${asset.unit} / ${description(asset.transformers)}`:'Belum tercatat sebagai gardu terpasang'});
  }
  work.garduImport=allocation.metadata;
  if(conflicts.length)work.garduImport.issue={message:'Rincian gardu atau trafo yang tersimpan berbeda dengan usulan dari Excel. Cocokkan dengan realisasi.',details:[...allocation.details,...conflicts]};
  if(changed||work.garduImport.issue){
    work.revision++;
    work.submitted=false;
    work.approval=null;
    if(changed)work.reviews={};
  }
}
