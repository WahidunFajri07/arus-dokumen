import { spawn } from 'node:child_process';
import './prepare-assets.mjs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const children=[];
let closing=false;
for(const args of [['--watch','server/index.ts'],['node_modules/vite/bin/vite.js','--port',process.env.ARUS_PORT||'5173','--host','127.0.0.1']]) {
  const child=spawn(process.execPath,args,{stdio:'inherit',env:process.env});children.push(child);
  child.on('exit',code=>{if(code&&!closing){closing=true;children.forEach(c=>c.kill());process.exitCode=code;}});
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{closing=true;children.forEach(c=>c.kill());});
