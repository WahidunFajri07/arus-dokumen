import { createServer, request } from 'node:http';
import { pathToFileURL } from 'node:url';
import { clientIpHeader, gatewayTokenHeader, normalizeIp } from './proxy-client.ts';

type GatewayOptions = { apiPort: number; webPort: number; token?: string; trustedProxyIp?: string };

export function createGateway({ apiPort, webPort, token, trustedProxyIp }: GatewayOptions) {
  const trustedProxy = normalizeIp(trustedProxyIp);
  if (trustedProxyIp && !trustedProxy) throw new Error('ARUS_TRUSTED_PROXY_IP harus berisi satu alamat IP.');

  return createServer((req, res) => {
    const api = req.url?.startsWith('/api/');
    const peer = normalizeIp(req.socket.remoteAddress);
    // The trusted reverse proxy must replace X-Forwarded-For with a single client address.
    const forwarded = peer && peer === trustedProxy ? normalizeIp(req.headers['x-forwarded-for']) : undefined;
    const clientIp = forwarded ?? peer;
    const headers = {...req.headers};
    delete headers[clientIpHeader];
    delete headers[gatewayTokenHeader];
    delete headers['x-forwarded-for'];
    if (clientIp) headers['x-forwarded-for'] = clientIp;
    if (api && token && clientIp) {
      headers[clientIpHeader] = clientIp;
      headers[gatewayTokenHeader] = token;
    }

    const upstream = request({hostname:'127.0.0.1',port:api ? apiPort : webPort,path:req.url,method:req.method,headers},response=> {
      res.writeHead(response.statusCode||502,response.headers);
      response.pipe(res);
    });
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8'});res.end('Workspace sedang memulai. Muat ulang beberapa saat lagi.');});
    req.pipe(upstream);
    res.on('close',()=>upstream.destroy());
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ARUS_PORT || 5173);
  const gateway = createGateway({
    apiPort: Number(process.env.ARUS_API_PORT || 3001),
    webPort: Number(process.env.ARUS_WEB_PORT || 5175),
    token: process.env.ARUS_GATEWAY_TOKEN,
    trustedProxyIp: process.env.ARUS_TRUSTED_PROXY_IP,
  });
  const host = process.env.ARUS_HOST || '127.0.0.1';
  gateway.listen(port, host, () => console.log(`Arus workspace: http://${host}:${port}`));
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => gateway.close(() => process.exit(0)));
}
