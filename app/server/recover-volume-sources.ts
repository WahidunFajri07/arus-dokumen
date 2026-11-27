import {readFileSync} from 'node:fs';
import {CIRI_FIX} from '../shared/ciri-fix.ts';
import {emptyAssets,text,type Work} from '../shared/domain.ts';
import type {ImportMapping} from '../shared/import-mapping.ts';
import {ciriInput,ciriVolumeSources} from './ciri-workbook.ts';
import {companionValues} from './companions.ts';
import {inspectSheet,readBook} from './importer.ts';
import {db,hash,records,transaction} from './store.ts';
import {mappedVolumeSources} from './workbook-volumes.ts';

export function recoverVolumeSources() {
  const groups=new Map<string,Work[]>();
  for(const work of records()){
    const group=groups.get(work.batchId);
    if(group)group.push(work);
    else groups.set(work.batchId,[work]);
  }
  const findBatch=db.prepare('SELECT hash,sheet,mapping FROM batches WHERE id=?');
  const uploads=db.prepare('SELECT path FROM uploads WHERE hash=? ORDER BY created DESC');
  const usedCompanions=db.prepare("SELECT 1 FROM audit WHERE target=? AND (action='import.completed' OR (action='import.created' AND json_extract(detail,'$.includeCompanions')=1)) LIMIT 1");
  const save=db.prepare("UPDATE records SET data=json_set(data,'$.volumeSources',json(?)) WHERE id=? AND json_type(data,'$.volumeSources') IS NULL");
  for(const [batchId,works] of groups){
    const pending=works.filter(work=>!work.volumeSources);
    if(!pending.length)continue;
    const batch=findBatch.get(batchId) as {hash:string;sheet:string;mapping:string}|undefined;
    if(!batch)continue;
    let book:ReturnType<typeof readBook>|undefined;
    for(const upload of uploads.all(batch.hash) as {path:string}[]){
      try {
        const bytes=readFileSync(upload.path);
        if(hash(bytes)!==batch.hash)continue;
        book=readBook(bytes);
        break;
      }catch{/* Retention may have removed an earlier copy. */}
    }
    const sheet=book?.Sheets[batch.sheet];
    if(!book||!sheet)continue;
    const sourceBook=book,mapping=JSON.parse(batch.mapping) as ImportMapping;
    const ciri=pending.some(work=>work.sourceFormat===CIRI_FIX)?ciriInput(inspectSheet(book,batch.sheet).headers):undefined;
    const companions=!!usedCompanions.get(batchId),counts=new Map<string,number>();
    if(companions)for(const work of works){const wo=text((work.sourceRaw??work.raw).wo);counts.set(wo,(counts.get(wo)??0)+1);}
    transaction(()=>{
      for(const work of pending){
        if(work.sourceHash!==batch.hash||work.sourceSheet!==batch.sheet)continue;
        const original=work.sourceRaw??work.raw;
        const isCiri=work.sourceFormat===CIRI_FIX;
        if(isCiri&&!ciri)continue;
        const main=ciri&&isCiri?ciriVolumeSources(sheet,work.sourceRow,ciri.columns,emptyAssets(original)):mappedVolumeSources(sheet,work.sourceRow,mapping);
        if(companions&&counts.get(text(original.wo))===1){
          const supplemental=companionValues(sourceBook,original).volumeSources;
          for(const asset of work.assets){
            const source=supplemental[asset.type];
            if(source?.quantity===asset.quantity&&source.unit===asset.unit&&(!isCiri||!main[asset.type]))main[asset.type]=source;
          }
        }
        save.run(JSON.stringify(main),work.id);
      }
    });
  }
}
