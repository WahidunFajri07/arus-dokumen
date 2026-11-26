import { existsSync,unlinkSync,statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { db,dataDir,audit } from './store.ts';
const artifactDir=path.join(dataDir,'artifacts');
const artifactName=(name:string)=>path.basename(name)===name&&/\.(pdf|xlsx)$/i.test(name);

export function queueArtifactRemoval(file:string) {
  const name=path.basename(file);
  if(artifactName(name)&&path.dirname(path.resolve(file))===artifactDir){
    db.prepare('INSERT OR IGNORE INTO artifact_cleanup(name) VALUES(?)').run(name);
  }
}

export function cleanDeletedArtifacts() {
  let removed=0;
  const done=db.prepare('DELETE FROM artifact_cleanup WHERE name=?');
  for(const {name} of db.prepare('SELECT name FROM artifact_cleanup').all() as {name:string}[]){
    if(artifactName(name)){
      try {unlinkSync(path.join(artifactDir,name));removed++;}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')continue;}
    }
    done.run(name);
  }
  return removed;
}

export function maintain() {
  const policy=JSON.parse((db.prepare("SELECT value FROM settings WHERE key='retention'").get() as any).value);
  const fileBefore=Date.now()-policy.files*86400000;
  let filesRemoved=cleanDeletedArtifacts();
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
