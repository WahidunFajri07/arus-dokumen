import { app } from './api.ts';
import { recoverJobs } from './jobs.ts';
import { maintain } from './maintenance.ts';
import { recoverVolumeSources } from './recover-volume-sources.ts';
import { recoverCiriGardu } from './recover-ciri-gardu.ts';
const port=Number(process.env.ARUS_API_PORT||3001);
try{recoverVolumeSources();}catch(e){console.error('Format volume Excel belum dapat dipulihkan:',(e as Error).message);}
try{recoverCiriGardu();}catch(e){console.error('Rincian gardu CIRI FIX belum dapat diperiksa:',(e as Error).message);}
const server=app.listen(port,process.env.ARUS_HOST||'127.0.0.1',()=>{console.log(`Arus API: http://127.0.0.1:${port}`);recoverJobs();try{maintain();}catch(e){console.error('Retensi belum dapat diterapkan:',(e as Error).message);}});
const retentionTimer=setInterval(()=>{try{maintain();}catch(e){console.error('Retensi:',(e as Error).message);}},86400000);retentionTimer.unref();
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>process.exit(0)));
