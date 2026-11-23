import { createServer, request } from 'node:http';
const port=Number(process.env.ARUS_PORT||5173);
const gateway=createServer((req,res)=> {
  const targetPort=req.url?.startsWith('/api/')?Number(process.env.ARUS_API_PORT||3001):Number(process.env.ARUS_WEB_PORT||5175);
  const upstream=request({hostname:'127.0.0.1',port:targetPort,path:req.url,method:req.method,headers:req.headers},response=> {
    res.writeHead(response.statusCode||502,response.headers);response.pipe(res);
  });
  upstream.on('error',()=>{if(!res.headersSent)res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8'});res.end('Workspace sedang memulai. Muat ulang beberapa saat lagi.');});
  req.pipe(upstream);
  res.on('close',()=>upstream.destroy());
});
gateway.listen(port,process.env.ARUS_HOST||'127.0.0.1',()=>console.log(`Arus workspace: http://127.0.0.1:${port}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>gateway.close(()=>process.exit(0)));
