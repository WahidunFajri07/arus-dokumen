import {readFileSync,existsSync} from 'node:fs';
import type {User,Work} from '../shared/domain.ts';
import {allowed,canAccess,text} from '../shared/domain.ts';
import {db,hash,records,saveWork,transaction,audit} from './store.ts';
import {readBook} from './importer.ts';
import {companionSummary,completeFromCompanions} from './companions.ts';
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
export function completeImport(user:User,batchId:string,apply=false,token?:string) {
  return transaction(()=>{
    const batch=db.prepare('SELECT * FROM batches WHERE id=?').get(batchId) as any;
    if(!batch)throw fail(404,'Impor tidak ditemukan.');
    if(!allowed(user,'operator')||(!allowed(user,'admin')&&batch.owner!==user.id))throw fail(403,'Hanya Operator pemilik impor atau Admin dengan peran Operator yang dapat melengkapi data.');
    const works=records().filter(w=>w.batchId===batchId);
    if(works.some(w=>!canAccess(user,w.raw.ulp)))throw fail(403,'Batch memuat ULP di luar akses Anda.');
    const upload=db.prepare('SELECT path FROM uploads WHERE hash=? ORDER BY created DESC LIMIT 1').get(batch.hash) as any;
    if(!upload||!existsSync(upload.path))throw fail(410,'File sumber sudah tidak tersedia. Unggah kembali workbook lengkap sebagai impor baru.');
    const bytes=readFileSync(upload.path);if(hash(bytes)!==batch.hash)throw fail(409,'File sumber berubah. Unggah kembali sebelum melengkapi data.');
    const book=readBook(bytes),sheets=companionSummary(book);
    if(!sheets.length)throw fail(400,'Workbook ini tidak memuat DATA SURAT atau AKTIVA dengan kolom NO WO. Lengkapi melalui formulir pekerjaan.');
    const locked=new Set((db.prepare('SELECT record_id FROM reservations UNION SELECT record_id FROM artifacts').all() as any[]).map(r=>r.record_id));
    for(const row of db.prepare('SELECT data FROM jobs').all() as any[])for(const item of JSON.parse(row.data).items??[])if(item.snapshot?.work?.id)locked.add(item.snapshot.work.id);
    const updates:{work:Work;filled:number;assetChanges:number}[]=[],warnings:string[]=[];let skipped=0;
    for(const work of works){if(locked.has(work.id)){skipped++;continue;}const result=completeFromCompanions(work,book,works.filter(w=>text(w.raw.wo)===text(work.raw.wo)).length===1);warnings.push(...result.warnings);if(result.filled||result.assetChanges)updates.push(result);}
    const planHash=hash(JSON.stringify({actor:user.id,batch:batch.hash,records:works.map(w=>[w.id,w.revision]),locked:works.filter(w=>locked.has(w.id)).map(w=>w.id).sort(),updates}));
    if(apply){
      if(token!==planHash)throw fail(409,'Data berubah. Periksa kembali ringkasan pengisian.');
      for(const {work} of updates){work.revision++;work.approval=null;work.submitted=false;work.reviews={};saveWork(work);}
      audit(user.id,'import.completed',batchId,{count:updates.length,sheets,skipped,warnings});
    }
    return {count:updates.length,fields:updates.reduce((s,w)=>s+w.filled,0),assets:updates.reduce((s,w)=>s+w.assetChanges,0),sheets,skipped,warnings,planHash,applied:apply};
  });
}
