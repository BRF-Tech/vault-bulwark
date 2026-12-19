import nodeCrypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fromB64Url, toB64, toB64Url } from '../src/lib/bytes.js';
import {
  decryptEncString,
  deriveMasterKey,
  encryptText,
  kdfFrom,
  masterPasswordHash,
  openUserKey,
  sendKeyFromMaterial,
  sendPasswordHash,
  stretchMasterKey,
} from '../src/lib/crypto.js';
import { makeAccount, openEncString } from './fake.mjs';

describe('bytes', () => {
  it('base64url round-trips without padding', () => {
    const bytes = new Uint8Array([251, 255, 0, 62, 63, 1]);
    const text = toB64Url(bytes);
    expect(text).not.toMatch(/[+/=]/);
    expect([...fromB64Url(text)]).toEqual([...bytes]);
  });
});

describe('kdfFrom', () => {
  it('takes PBKDF2 and Argon2id in either case of the prelogin answer', () => {
    expect(kdfFrom({ kdf: 0, kdfIterations: 600000 })).toEqual({ type: 0, iterations: 600000 });
    expect(kdfFrom({ Kdf: 1, KdfIterations: 3, KdfMemory: 64, KdfParallelism: 4 })).toEqual({ type: 1, iterations: 3, memory: 64, parallelism: 4 });
  });
  it('refuses weak, huge or unknown settings', () => {
    for (const p of [{ kdf: 0, kdfIterations: 1 }, { kdf: 0, kdfIterations: 1e9 }, { kdf: 1, kdfIterations: 3, kdfMemory: 4096, kdfParallelism: 4 }, { kdf: 7, kdfIterations: 5000 }, {}]) {
      expect(() => kdfFrom(p)).toThrow(/bad_kdf/);
    }
  });
});

describe('keys, as node:crypto computes them', () => {
  const email = 'Person@Example.com';
  const password = 'correct horse battery staple';

  it('master key and password hash (PBKDF2)', async () => {
    const mk = await deriveMasterKey(password, ` ${email} `, { type: 0, iterations: 5000 });
    expect(Buffer.from(mk).equals(nodeCrypto.pbkdf2Sync(password, email.toLowerCase(), 5000, 32, 'sha256'))).toBe(true);
    const hash = await masterPasswordHash(mk, password);
    expect(hash).toBe(nodeCrypto.pbkdf2Sync(mk, password, 1, 32, 'sha256').toString('base64'));
  });

  it('stretches with HKDF-Expand only (no extract step)', async () => {
    const mk = nodeCrypto.randomBytes(32);
    const { enc, mac } = await stretchMasterKey(new Uint8Array(mk));
    expect(Buffer.from(enc).equals(nodeCrypto.createHmac('sha256', mk).update('enc\x01').digest())).toBe(true);
    expect(Buffer.from(mac).equals(nodeCrypto.createHmac('sha256', mk).update('mac\x01').digest())).toBe(true);
  });

  it('opens a user key protected the way Bitwarden clients do it', async () => {
    const account = makeAccount('a@example.com', password, 5000);
    const mk = await deriveMasterKey(password, 'a@example.com', { type: 0, iterations: 5000 });
    const key = await openUserKey(account.protectedKey, mk);
    expect(Buffer.from([...key.enc, ...key.mac]).equals(account.userKey)).toBe(true);
  });

  it('a wrong master key fails the MAC check', async () => {
    const account = makeAccount('a@example.com', password, 5000);
    await expect(openUserKey(account.protectedKey, new Uint8Array(32))).rejects.toThrow(/bad_password/);
  });

  it('refuses a key it cannot open (v2 COSE keys)', async () => {
    await expect(openUserKey('7.abcd', new Uint8Array(32))).rejects.toThrow(/unsupported_key/);
  });

  it('Argon2id uses SHA-256(email) as salt and MiB as memory', async () => {
    const kdf = { type: 1, iterations: 2, memory: 16, parallelism: 1 };
    const a = await deriveMasterKey(password, email, kdf);
    const b = await deriveMasterKey(password, email.toLowerCase(), kdf);
    expect(a).toHaveLength(32);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const { argon2id } = await import('@noble/hashes/argon2.js');
    const salt = nodeCrypto.createHash('sha256').update(email.toLowerCase()).digest();
    expect(Buffer.from(argon2id(password, salt, { t: 2, m: 16 * 1024, p: 1, dkLen: 32 })).equals(Buffer.from(a))).toBe(true);
  }, 30000);
});

describe('Send keys', () => {
  it('derives the Send key with full HKDF (salt bitwarden-send, info send)', async () => {
    const material = nodeCrypto.randomBytes(16);
    const key = await sendKeyFromMaterial(new Uint8Array(material));
    const want = Buffer.from(nodeCrypto.hkdfSync('sha256', material, 'bitwarden-send', 'send', 64));
    expect(Buffer.from([...key.enc, ...key.mac]).equals(want)).toBe(true);
  });

  it('encrypts text node:crypto can open, and reads it back', async () => {
    const key = await sendKeyFromMaterial(new Uint8Array(16));
    const enc = await encryptText('şifre: Ğ1 & <b>', key);
    expect(enc).toMatch(/^2\.[^|]+\|[^|]+\|[^|]+$/);
    expect(openEncString(enc, Buffer.from(key.enc), Buffer.from(key.mac)).toString('utf8')).toBe('şifre: Ğ1 & <b>');
    expect(Buffer.from(await decryptEncString(enc, key)).toString('utf8')).toBe('şifre: Ğ1 & <b>');
  });

  it('hashes a Send password as PBKDF2(password, key material, 100000)', async () => {
    const material = nodeCrypto.randomBytes(16);
    expect(await sendPasswordHash('pw', new Uint8Array(material))).toBe(nodeCrypto.pbkdf2Sync('pw', material, 100000, 32, 'sha256').toString('base64'));
    expect(toB64(new Uint8Array([1]))).toBe('AQ==');
  });
});
