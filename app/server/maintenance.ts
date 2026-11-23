import { existsSync,unlinkSync,statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { db,dataDir,audit } from './store.ts';
export function maintain() {
  const policy=JSON.parse((db.prepare("SELECT value FROM settings WHERE key='retention'").get() as any).value);
  const fileBefore=Date.now()-policy.files*86400000;
  let filesRemoved=0;
  for(const dir of ['uploads','artifacts']) {
    const rows=db.prepare(`SELECT path FROM ${dir==='uploads'?'uploads':'artifacts'}`).all() as any[];
    for(const row of rows) {
      const target=path.resolve(row.path),expected=path.join(dataDir,dir)+path.sep;
      if(target.startsWith(expected)&&existsSync(target)&&statSync(target).mtimeMs<fileBefore){unlinkSync(target);filesRemoved++;}
    }
  }
  db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
  const result=db.prepare('DELETE FROM audit WHERE created<?').run(new Date(Date.now()-policy.audit*86400000).toISOString());
  if(filesRemoved||Number(result.changes))audit('system','retention.applied','workspace',{filesRemoved,auditRemoved:Number(result.changes)});
  return {filesRemoved,auditRemoved:Number(result.changes)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){console.log(JSON.stringify(maintain()));db.close();}
