import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export function validateAccountInput({ email, password, confirmation }) {
  const rawEmail = String(email ?? '').trim();
  const normalizedEmail = rawEmail.toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(normalizedEmail) || normalizedEmail.length > 150) {
    throw new Error('Format email tidak valid.');
  }

  const rawPassword = String(password ?? '');
  if (rawPassword.length < 10 || rawPassword.length > 200) {
    throw new Error('Kata sandi minimal 10 karakter (maksimal 200 karakter).');
  }

  const rawConfirmation = String(confirmation ?? '');
  if (rawPassword !== rawConfirmation) {
    throw new Error('Konfirmasi kata sandi tidak cocok.');
  }

  const localPart = rawEmail.split('@')[0]?.trim();
  const name = localPart && localPart.length >= 2 ? localPart.slice(0, 80) : 'Administrator';

  return {
    email: normalizedEmail,
    name,
    roles: ['admin', 'reviewer', 'operator'],
    units: ['*'],
  };
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${digest}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, digest] = stored.split(':');
  if (!salt || !digest) return false;
  const computed = scryptSync(password, salt, 64);
  const expected = Buffer.from(digest, 'hex');
  if (computed.length !== expected.length) return false;
  return timingSafeEqual(computed, expected);
}

export function deriveAccountPayload(input) {
  const { email, name, roles, units } = validateAccountInput(input);
  return {
    id: randomUUID(),
    email,
    name,
    passwordHash: hashPassword(input.password),
    roles,
    units,
  };
}

const lineReaders = new WeakMap();
function sharedLineReader(input) {
  let state = lineReaders.get(input);
  if (!state) {
    const rl = readline.createInterface({ input, output: null });
    state = { rl, queue: [], waiters: [], closed: false };
    rl.on('line', line => {
      const waiter = state.waiters.shift();
      if (waiter) waiter(line);
      else state.queue.push(line);
    });
    rl.on('close', () => {
      state.closed = true;
      while (state.waiters.length) state.waiters.shift()('');
    });
    lineReaders.set(input, state);
  }
  return state;
}

function nextPlainLine(input) {
  const state = sharedLineReader(input);
  if (state.queue.length) return Promise.resolve(state.queue.shift());
  if (state.closed) return Promise.resolve('');
  return new Promise(resolve => state.waiters.push(resolve));
}

export function readMaskedLine(promptText, input = process.stdin, output = process.stdout) {
  return new Promise((resolve, reject) => {
    output.write(promptText);

    if (!input.isTTY) {
      nextPlainLine(input).then(resolve, reject);
      return;
    }

    let buffer = '';
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();

    const cleanup = () => {
      input.removeListener('data', onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write('\n');
    };

    const onData = chunk => {
      const chars = chunk.toString('utf8');

      for (const char of chars) {
        if (char === '\u0003') { // Ctrl+C
          cleanup();
          reject(new Error('Input dibatalkan oleh pengguna.'));
          return;
        }

        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(buffer);
          return;
        }

        if (char === '\u0008' || char === '\x7f') { // Backspace
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
            output.write('\b \b');
          }
          continue;
        }

        if (char >= ' ' && char !== '\x7f') {
          buffer += char;
          output.write('*');
        }
      }
    };

    input.on('data', onData);
  });
}

export function readPlainLine(promptText, input = process.stdin, output = process.stdout) {
  output.write(promptText);
  return nextPlainLine(input).then(line => line.trim());
}

export function createAccountInDatabase(payload, options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.ARUS_DATA_DIR || 'data');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  mkdirSync(path.join(dataDir, 'artifacts'), { recursive: true });

  const dbPath = path.join(dataDir, 'arus.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,roles TEXT NOT NULL,units TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL);`);

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT id FROM users WHERE email=?').get(payload.email);
    if (existing) throw new Error(`Email ${payload.email} sudah terdaftar.`);

    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(
      payload.id,
      payload.email,
      payload.name,
      payload.passwordHash,
      JSON.stringify(payload.roles),
      JSON.stringify(payload.units)
    );

    const auditId = randomUUID();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(
      auditId,
      payload.id,
      'account.created',
      payload.id,
      JSON.stringify({ roles: payload.roles, units: payload.units, source: 'cli' }),
      now
    );

    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore rollback error */ }
    db.close();
    throw error;
  }

  db.close();
  return { dbPath, payload };
}

export async function main() {
  const scriptDir = fileURLToPath(new URL('.', import.meta.url));
  const appRoot = path.resolve(scriptDir, '..');
  process.chdir(appRoot);

  console.log('Tambah Akun ARUS (Terminal)');
  console.log('Peran default: Admin, Pemeriksa, Operator (Semua ULP)\n');

  try {
    const email = await readPlainLine('Email: ');
    const password = await readMaskedLine('Password: ');
    const confirmation = await readMaskedLine('Ulangi password: ');

    const payload = deriveAccountPayload({ email, password, confirmation });
    const { dbPath } = createAccountInDatabase(payload);

    console.log(`\nAkun berhasil dibuat: ${payload.email}`);
    console.log(`Nama tampilan : ${payload.name}`);
    console.log(`Database      : ${dbPath}`);
    console.log('Silakan masuk di http://127.0.0.1:5173 menggunakan akun baru.');
  } catch (error) {
    console.error(`\nGagal membuat akun: ${error.message}`);
    process.exit(process.exitCode ?? 1);
  }
}

const currentFile = fileURLToPath(import.meta.url);
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedFile && currentFile === invokedFile) {
  main();
}
