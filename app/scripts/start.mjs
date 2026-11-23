import { spawn } from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const children=[];
let closing=false;
for(const args of [['server/index.ts'],['node_modules/vinext/dist/cli.js','start','--port',process.env.ARUS_WEB_PORT||'5175','--hostname','127.0.0.1'],['server/gateway.ts']]) {
  const child=spawn(process.execPath,args,{stdio:'inherit',env:process.env});children.push(child);
  child.on('exit',code=>{if(code&&!closing){closing=true;children.forEach(c=>c.kill());process.exitCode=code;}});
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{closing=true;children.forEach(c=>c.kill());});
