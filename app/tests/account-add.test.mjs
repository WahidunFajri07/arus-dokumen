import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  validateAccountInput,
  hashPassword,
  verifyPassword,
  deriveAccountPayload,
  createAccountInDatabase,
} from '../scripts/account-add.mjs';

function schemaDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'arus.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,roles TEXT NOT NULL,units TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL);`);
  db.close();
}

test('validateAccountInput: accepts valid email and matching 10+ character password', () => {
  const result = validateAccountInput({
    email: 'Admin.Arus@pln.co.id',
    password: 'PasswordSuper10',
    confirmation: 'PasswordSuper10',
  });
  assert.equal(result.email, 'admin.arus@pln.co.id');
  assert.equal(result.name, 'Admin.Arus');
});

test('validateAccountInput: rejects invalid email format', () => {
  assert.throws(
    () => validateAccountInput({
      email: 'bukan-email',
      password: 'PasswordSuper10',
      confirmation: 'PasswordSuper10',
    }),
    /Format email tidak valid/
  );
});

test('validateAccountInput: rejects password under 10 chars', () => {
  assert.throws(
    () => validateAccountInput({
      email: 'admin@pln.co.id',
      password: 'short',
      confirmation: 'short',
    }),
    /Kata sandi minimal 10 karakter/
  );
});

test('validateAccountInput: rejects mismatched confirmation', () => {
  assert.throws(
    () => validateAccountInput({
      email: 'admin@pln.co.id',
      password: 'PasswordSuper10',
      confirmation: 'PasswordBeda10',
    }),
    /Konfirmasi kata sandi tidak cocok/
  );
});

test('hashPassword: creates scrypt salt and digest that verifies correctly', () => {
  const raw = 'PasswordSuper10';
  const hashed = hashPassword(raw);
  assert.match(hashed, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.notEqual(hashed, raw);
  assert.equal(verifyPassword(raw, hashed), true);
  assert.equal(verifyPassword('WrongPassword10', hashed), false);
});

test('deriveAccountPayload: applies full-access defaults', () => {
  const payload = deriveAccountPayload({
    email: 'Petugas.Lapangan@PLN.co.id',
    password: 'PasswordPanjang123',
    confirmation: 'PasswordPanjang123',
  });
  assert.equal(payload.email, 'petugas.lapangan@pln.co.id');
  assert.equal(payload.name, 'Petugas.Lapangan');
  assert.deepEqual(payload.roles, ['admin', 'reviewer', 'operator']);
  assert.deepEqual(payload.units, ['*']);
  assert.equal(verifyPassword('PasswordPanjang123', payload.passwordHash), true);
});

test('createAccountInDatabase: inserts user and account.created audit row', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'arus-account-'));
  try {
    schemaDb(dataDir);
    const payload = deriveAccountPayload({
      email: 'admin@pln.co.id',
      password: 'PasswordPanjang123',
      confirmation: 'PasswordPanjang123',
    });
    const { dbPath } = createAccountInDatabase(payload, { dataDir });
    assert.equal(dbPath, path.join(dataDir, 'arus.sqlite'));

    const db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare('SELECT email,name,roles,units FROM users').get();
    assert.equal(row.email, 'admin@pln.co.id');
    assert.deepEqual(JSON.parse(row.roles), ['admin', 'reviewer', 'operator']);
    assert.deepEqual(JSON.parse(row.units), ['*']);
    const actions = db.prepare('SELECT action FROM audit').all().map(a => a.action);
    assert.deepEqual(actions, ['account.created']);
    db.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('createAccountInDatabase: duplicate email throws and writes nothing', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'arus-account-'));
  try {
    schemaDb(dataDir);
    const input = {
      email: 'duplikat@pln.co.id',
      password: 'PasswordPanjang123',
      confirmation: 'PasswordPanjang123',
    };
    createAccountInDatabase(deriveAccountPayload(input), { dataDir });

    assert.throws(
      () => createAccountInDatabase(deriveAccountPayload(input), { dataDir }),
      /sudah terdaftar/
    );

    const db = new DatabaseSync(path.join(dataDir, 'arus.sqlite'), { readOnly: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, 1);
    db.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('createAccountInDatabase: duplicate check ignores email case', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'arus-account-'));
  try {
    schemaDb(dataDir);
    createAccountInDatabase(deriveAccountPayload({
      email: 'admin@pln.co.id',
      password: 'PasswordPanjang123',
      confirmation: 'PasswordPanjang123',
    }), { dataDir });

    assert.throws(
      () => createAccountInDatabase(deriveAccountPayload({
        email: 'ADMIN@pln.co.id',
        password: 'PasswordPanjang123',
        confirmation: 'PasswordPanjang123',
      }), { dataDir }),
      /sudah terdaftar/
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
