import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function getDefaultArusPorts() {
  return [
    Number(process.env.ARUS_PORT || 5173),
    Number(process.env.ARUS_WEB_PORT || 5175),
    Number(process.env.ARUS_API_PORT || 3002),
  ];
}

export function parseNetstatOutput(output, targetPorts) {
  const pids = new Set();
  for (const raw of output.split('\n')) {
    const fields = raw.trim().split(/\s+/);
    if (fields.length < 5) continue;
    const [proto, local, , state, pidField] = fields;
    if (!/^TCP/i.test(proto) || state !== 'LISTENING') continue;
    const port = Number(local.slice(local.lastIndexOf(':') + 1));
    const pid = Number(pidField);
    if (!targetPorts.includes(port)) continue;
    if (!Number.isFinite(pid) || pid <= 4) continue;
    pids.add(pid);
  }
  return [...pids];
}

export function parseLsofOutput(output) {
  const pids = new Set();
  for (const raw of output.split('\n')) {
    const pid = Number(raw.trim());
    if (!Number.isInteger(pid) || pid <= 1) continue;
    pids.add(pid);
  }
  return [...pids];
}

function listeningPids(ports) {
  const isWindows = process.platform === 'win32';
  const found = new Set();
  try {
    if (isWindows) {
      const text = execSync('netstat -ano', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      parseNetstatOutput(text, ports).forEach(pid => found.add(pid));
    } else {
      const query = ports.join(',');
      const text = execSync(`lsof -nP -iTCP:${query} -sTCP:LISTEN -t`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      parseLsofOutput(text).forEach(pid => found.add(pid));
    }
  } catch {
    // no listeners, or the platform tool is unavailable
  }
  return [...found];
}

function arusProcessPids() {
  if (process.platform !== 'win32') return [];
  try {
    const text = execSync('wmic process get ProcessId,CommandLine /format:list', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const pids = [];
    let command = '';
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('CommandLine=')) command = line.slice('CommandLine='.length).toLowerCase();
      if (line.startsWith('ProcessId=')) {
        const pid = Number(line.slice('ProcessId='.length));
        if (pid > 1 && /scripts[\\/]dev\.mjs|scripts[\\/]start\.mjs|server[\\/]index\.ts|vinext[\\/]dist[\\/]cli\.js/.test(command)) pids.push(pid);
        command = '';
      }
    }
    return pids;
  } catch {
    return [];
  }
}

export function stopServers(ports = getDefaultArusPorts()) {
  const pids = new Set([...listeningPids(ports), ...arusProcessPids()]);
  const stopped = [];
  for (const pid of pids) {
    if (pid === process.pid) continue;
    try {
      execSync(process.platform === 'win32' ? `taskkill /PID ${pid} /T /F` : `kill -9 ${pid}`, { stdio: 'ignore' });
      stopped.push(pid);
    } catch {
      // already gone
    }
  }
  return stopped;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ports = getDefaultArusPorts();
  const stopped = stopServers(ports);
  console.log(stopped.length ? `Server ARUS dihentikan: PID ${stopped.join(', ')}.` : `Tidak ada server ARUS di port ${ports.join(', ')}.`);
}