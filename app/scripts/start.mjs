import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeIp } from '../server/proxy-client.ts';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const trustedProxyIp = process.env.ARUS_TRUSTED_PROXY_IP;
if ((trustedProxyIp || process.env.ARUS_HTTPS === '1') && !normalizeIp(trustedProxyIp)) {
  throw new Error('Tetapkan ARUS_TRUSTED_PROXY_IP ke alamat IP reverse proxy sebelum menjalankan gateway di balik HTTPS.');
}

const env = {...process.env};
delete env.ARUS_GATEWAY_TOKEN;
const internalEnv = {...env, ARUS_GATEWAY_TOKEN: randomBytes(32).toString('hex')};
const services = [
  { args: ['server/index.ts'], env: {...internalEnv, ARUS_HOST: '127.0.0.1'} },
  { args: ['node_modules/vinext/dist/cli.js','start','--port',env.ARUS_WEB_PORT||'5175','--hostname','127.0.0.1'], env },
  { args: ['server/gateway.ts'], env: internalEnv },
];
const children = [];
let closing = false;
function stop(code) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
for (const service of services) {
  const child = spawn(process.execPath, service.args, {stdio:'inherit', env:service.env});
  children.push(child);
  child.once('error', error => {
    console.error(`Gagal menjalankan ${service.args[0]}: ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (closing) return;
    console.error(`${service.args[0]} berhenti (${signal ?? code}).`);
    stop(code || 1);
  });
}
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => stop(0));
