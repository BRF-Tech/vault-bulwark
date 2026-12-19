// The parts of Bitwarden's client encryption a Send needs, on WebCrypto:
//
//   master key        PBKDF2-SHA256(password, email) or Argon2id(password, SHA-256(email))
//   password hash     PBKDF2-SHA256(master key, password, 1): what the vault checks at sign-in
//   stretched key     HKDF-Expand(master key, "enc" / "mac"): opens the account's user key
//   EncString type 2  AES-256-CBC + HMAC-SHA256, written "2.<iv>|<data>|<mac>"
//   Send key          HKDF-SHA256(16 random bytes, salt "bitwarden-send", info "send", 64 bytes)
//
// Nothing here keeps a key: callers hold them in local variables and wipe them.

import { argon2idAsync } from '@noble/hashes/argon2.js';
import { concat, equalBytes, fromB64, toB64, utf8, wipe } from './bytes.js';
import { VaultError } from './errors.js';

export const KDF_PBKDF2 = 0;
export const KDF_ARGON2ID = 1;
export const SEND_PASSWORD_ITERATIONS = 100000;

function subtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') throw new VaultError('no_webcrypto');
  return c.subtle;
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

async function pbkdf2(secret, salt, iterations, bytes = 32) {
  const s = subtle();
  const key = await s.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, bytes * 8));
}

async function hmac(key, data) {
  const s = subtle();
  const k = await s.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await s.sign('HMAC', k, data));
}

async function sha256(data) {
  return new Uint8Array(await subtle().digest('SHA-256', data));
}

/**
 * The account's KDF settings from the vault's prelogin answer, checked
 * against what Bitwarden clients accept, so a vault can't make the browser
 * run a weak or endless derivation.
 */
export function kdfFrom(prelogin) {
  const p = prelogin || {};
  const pick = (...names) => {
    for (const n of names) if (p[n] !== undefined && p[n] !== null) return p[n];
    return null;
  };
  const type = Number(pick('kdf', 'Kdf'));
  const iterations = Number(pick('kdfIterations', 'KdfIterations'));
  const memory = pick('kdfMemory', 'KdfMemory');
  const parallelism = pick('kdfParallelism', 'KdfParallelism');
  if (type === KDF_PBKDF2) {
    if (!Number.isInteger(iterations) || iterations < 5000 || iterations > 2000000) throw new VaultError('bad_kdf');
    return { type, iterations };
  }
  if (type === KDF_ARGON2ID) {
    const m = Number(memory);
    const par = Number(parallelism);
    if (!Number.isInteger(iterations) || iterations < 2 || iterations > 10) throw new VaultError('bad_kdf');
    if (!Number.isInteger(m) || m < 16 || m > 1024) throw new VaultError('bad_kdf');
    if (!Number.isInteger(par) || par < 1 || par > 16) throw new VaultError('bad_kdf');
    return { type, iterations, memory: m, parallelism: par };
  }
  throw new VaultError('bad_kdf');
}

export async function deriveMasterKey(password, email, kdf) {
  const pw = utf8(password);
  const salt = utf8(email.trim().toLowerCase());
  try {
    if (kdf.type === KDF_PBKDF2) return await pbkdf2(pw, salt, kdf.iterations);
    const saltHash = await sha256(salt);
    return await argon2idAsync(pw, saltHash, {
      t: kdf.iterations,
      m: kdf.memory * 1024,
      p: kdf.parallelism,
      dkLen: 32,
      asyncTick: 20,
    });
  } finally {
    wipe(pw);
  }
}

/** What the vault's token endpoint takes as `password`. */
export async function masterPasswordHash(masterKey, password) {
  const pw = utf8(password);
  try {
    return toB64(await pbkdf2(masterKey, pw, 1));
  } finally {
    wipe(pw);
  }
}

/** HKDF-Expand (RFC 5869) for one 32-byte block, as Bitwarden stretches the master key. */
async function expandBlock(prk, info) {
  return hmac(prk, concat(utf8(info), new Uint8Array([1])));
}

export async function stretchMasterKey(masterKey) {
  return { enc: await expandBlock(masterKey, 'enc'), mac: await expandBlock(masterKey, 'mac') };
}

/** A 64-byte symmetric key as Bitwarden lays it out: encryption key, then MAC key. */
export function splitKey(bytes) {
  if (!bytes || bytes.length !== 64) throw new VaultError('unsupported_key');
  return { enc: bytes.slice(0, 32), mac: bytes.slice(32, 64) };
}

export function wipeKey(key) {
  if (key) wipe(key.enc, key.mac);
}

/** Parses "<type>.<iv>|<data>|<mac>". */
export function parseEncString(text) {
  if (typeof text !== 'string') throw new VaultError('unsupported_key');
  const dot = text.indexOf('.');
  if (dot < 1) throw new VaultError('unsupported_key');
  const type = Number(text.slice(0, dot));
  const parts = text.slice(dot + 1).split('|');
  if (type === 2 && parts.length === 3) {
    return { type, iv: fromB64(parts[0]), data: fromB64(parts[1]), mac: fromB64(parts[2]) };
  }
  if (type === 0 && parts.length === 2) {
    return { type, iv: fromB64(parts[0]), data: fromB64(parts[1]), mac: null };
  }
  throw new VaultError('unsupported_key');
}

async function aesCbc(op, keyBytes, iv, data) {
  const s = subtle();
  const key = await s.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, [op]);
  return new Uint8Array(await s[op]({ name: 'AES-CBC', iv }, key, data));
}

/**
 * Opens an EncString. Type 2 needs `key` with `enc` and `mac` and checks the
 * MAC first; type 0 (accounts from before 2018) has no MAC and uses `enc` alone.
 */
export async function decryptEncString(text, key) {
  const e = parseEncString(text);
  if (e.type === 2) {
    if (!key.mac) throw new VaultError('unsupported_key');
    const mac = await hmac(key.mac, concat(e.iv, e.data));
    if (!equalBytes(mac, e.mac)) throw new VaultError('bad_password');
  }
  try {
    return await aesCbc('decrypt', key.enc, e.iv, e.data);
  } catch {
    throw new VaultError('bad_password');
  }
}

export async function encryptToEncString(bytes, key) {
  const iv = randomBytes(16);
  const data = await aesCbc('encrypt', key.enc, iv, bytes);
  const mac = await hmac(key.mac, concat(iv, data));
  return `2.${toB64(iv)}|${toB64(data)}|${toB64(mac)}`;
}

export async function encryptText(text, key) {
  return encryptToEncString(utf8(text), key);
}

/**
 * The account's user key from the token answer's protected key, opened with
 * the stretched master key (type 2) or the master key itself (type 0).
 */
export async function openUserKey(protectedKey, masterKey) {
  if (typeof protectedKey !== 'string' || !/^[02]\./.test(protectedKey)) throw new VaultError('unsupported_key');
  if (protectedKey.startsWith('0.')) return splitKey(await decryptEncString(protectedKey, { enc: masterKey, mac: null }));
  const stretched = await stretchMasterKey(masterKey);
  try {
    return splitKey(await decryptEncString(protectedKey, stretched));
  } finally {
    wipeKey(stretched);
  }
}

/** The key a Send's contents are encrypted with, from the material in its link. */
export async function sendKeyFromMaterial(material) {
  const s = subtle();
  const ikm = await s.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  const bits = await s.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8('bitwarden-send'), info: utf8('send') },
    ikm,
    512,
  );
  return splitKey(new Uint8Array(bits));
}

/** A Send's password as the vault stores it: proof the visitor knows it, not a key. */
export async function sendPasswordHash(password, material) {
  return toB64(await pbkdf2(utf8(password), material, SEND_PASSWORD_ITERATIONS));
}
