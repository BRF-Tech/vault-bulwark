// The vault's API (Vaultwarden or Bitwarden), reached through the webmail's
// secret proxy with the "vault" credential.
//
// Sign-in sends the master password hash to the token endpoint and asks the
// proxy to capture the answer's access_token: the token stays on the webmail
// server, the plugin gets the rest of the answer (the protected user key).
// Once the Send is made, forgetToken() replaces the stored token with the
// vault's public version string, so no usable token stays behind.

import { toB64Url, wipe } from './bytes.js';
import {
  encryptText,
  encryptToEncString,
  randomBytes,
  sendKeyFromMaterial,
  sendPasswordHash,
  wipeKey,
} from './crypto.js';
import { VaultError } from './errors.js';
import { originOf } from './config.js';

export const CREDENTIAL = 'vault';
export const DEVICE_KEY = 'device';
export const DEVICE_NAME = 'Bulwark Mail';
/** Bitwarden's device type for a browser it doesn't know. */
export const DEVICE_TYPE = 14;
/** The Bitwarden client this speaks like. Vaultwarden 2026.11 and Bitwarden refuse a sign-in without one. */
export const CLIENT_VERSION = '2026.11.0';

export const TWO_FACTOR = { authenticator: 0, email: 1 };

/** Two-step login is needed; `providers` are the methods the account has. */
export class TwoFactorRequired extends VaultError {
  constructor(providers, emailHint) {
    super('two_factor');
    this.providers = providers;
    this.emailHint = emailHint || '';
  }
}

function parse(body) {
  if (body && typeof body === 'object') return body;
  if (typeof body !== 'string' || !body) return {};
  try {
    const data = JSON.parse(body);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

/** The message a Bitwarden-style error answer carries, in any of its shapes. */
export function messageOf(data) {
  if (!data || typeof data !== 'object') return '';
  const model = data.ErrorModel || data.errorModel || {};
  return String(data.error_description || model.Message || model.message || data.message || data.Message || '').trim();
}

async function call(api, url, init) {
  let res;
  try {
    res = await api.proxy.fetch(CREDENTIAL, url, init);
  } catch (err) {
    const text = String((err && err.message) || err);
    if (/too many|rate/i.test(text)) throw new VaultError('rate_limited');
    if (/no such credential/i.test(text)) throw new VaultError('not_connected');
    throw new VaultError('unreachable', text);
  }
  if (!res) throw new VaultError('unreachable');
  if (res.proxyError) {
    if (res.status === 429) throw new VaultError('rate_limited');
    throw new VaultError('unreachable', String(res.proxyError));
  }
  if (res.status === 429) throw new VaultError('rate_limited');
  return { status: res.status, ok: !!res.ok, data: parse(res.body) };
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** This browser's device id for the vault, made once. Not a secret. */
export async function deviceId(api) {
  const stored = await api.storage.get(DEVICE_KEY).catch(() => null);
  if (typeof stored === 'string' && /^[0-9a-f-]{36}$/.test(stored)) return stored;
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  await api.storage.set(DEVICE_KEY, id).catch(() => {});
  return id;
}

/** The account's KDF settings (not secret: the vault tells anyone who asks). */
export async function prelogin(api, base, email) {
  const body = JSON.stringify({ email: email.trim() });
  let res = await call(api, `${base}/identity/accounts/prelogin`, { method: 'POST', headers: JSON_HEADERS, body });
  if (res.status === 404 || res.status === 405) {
    res = await call(api, `${base}/api/accounts/prelogin`, { method: 'POST', headers: JSON_HEADERS, body });
  }
  if (!res.ok) throw new VaultError('failed', messageOf(res.data) || `HTTP ${res.status}`);
  return res.data;
}

function tokenForm({ email, hash, device, twoFactor }) {
  const form = new URLSearchParams({
    grant_type: 'password',
    username: email.trim(),
    password: hash,
    scope: 'api offline_access',
    client_id: 'web',
    deviceType: String(DEVICE_TYPE),
    deviceIdentifier: device,
    deviceName: DEVICE_NAME,
  });
  if (twoFactor) {
    form.set('twoFactorToken', String(twoFactor.code).replace(/\s+/g, ''));
    form.set('twoFactorProvider', String(twoFactor.provider));
    form.set('twoFactorRemember', '0');
  }
  return form.toString();
}

function tokenInit(input, capture) {
  return {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      'Device-Type': String(DEVICE_TYPE),
      'Bitwarden-Client-Version': CLIENT_VERSION,
    },
    body: tokenForm(input),
    ...(capture ? { capture: { secret: 'access_token' } } : {}),
  };
}

function providersOf(data) {
  const map = data.TwoFactorProviders2 || data.twoFactorProviders2;
  const list = map && typeof map === 'object' ? Object.keys(map) : (data.TwoFactorProviders || data.twoFactorProviders || []);
  const providers = [...new Set(list.map(Number).filter(Number.isInteger))];
  let emailHint = '';
  const email = map && (map['1'] || map[1]);
  if (email && typeof email === 'object') emailHint = String(email.Email || email.email || '');
  return { providers, emailHint };
}

/** Turns a refused sign-in into the error the person sees. */
export function signInError(data, withCode) {
  const { providers, emailHint } = providersOf(data);
  const message = messageOf(data);
  if (providers.length && !withCode) return new TwoFactorRequired(providers, emailHint);
  if (withCode && (providers.length || /two.?factor|totp|token|code/i.test(message))) return new VaultError('two_factor_code');
  if (/password is incorrect|username or password/i.test(message)) return new VaultError('bad_password');
  if (/verify your email/i.test(message)) return new VaultError('verify_email');
  if (/disabled/i.test(message)) return new VaultError('account_disabled');
  if (/sso sign-in is required|single sign-on/i.test(message)) return new VaultError('sso_required');
  return new VaultError('failed', message || 'sign-in refused');
}

/**
 * Signs in and has the proxy keep the access token. Answers the protected
 * user key ("2.…"). A refused attempt is asked again without the capture to
 * read why (the proxy drops the body of a refused capture): with the same
 * input it is refused again, and a token that came back anyway is dropped.
 */
export async function signIn(api, base, input) {
  const first = await call(api, `${base}/identity/connect/token`, tokenInit(input, true));
  if (first.ok && first.data.captured === true) {
    const key = first.data.Key || first.data.key;
    if (typeof key !== 'string') throw new VaultError('unsupported_key');
    return key;
  }
  if (first.ok) throw new VaultError('failed', 'the webmail did not keep the sign-in');
  if (first.status >= 500) throw new VaultError('unreachable', `HTTP ${first.status}`);
  if (input.twoFactor) throw new VaultError('two_factor_code');
  const again = await call(api, `${base}/identity/connect/token`, tokenInit(input, false));
  if (again.ok) {
    wipeAnswer(again.data);
    throw new VaultError('failed', 'try again');
  }
  throw signInError(again.data, false);
}

function wipeAnswer(data) {
  if (data && typeof data === 'object') for (const k of Object.keys(data)) data[k] = null;
}

/** Asks the vault to email a two-step login code (Bitwarden's "send code"). */
export async function sendEmailCode(api, base, { email, hash, device }) {
  const res = await call(api, `${base}/api/two-factor/send-email-login`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ email: email.trim(), masterPasswordHash: hash, deviceIdentifier: device }),
  });
  if (!res.ok) throw signInError(res.data, true);
}

/**
 * Replaces the token the proxy keeps with the vault's public version string,
 * so the connection stays (no second approval next time) but holds nothing
 * usable. Falls back to disconnecting.
 */
export async function forgetToken(api, base) {
  try {
    const res = await call(api, `${base}/api/config`, { method: 'GET', headers: { Accept: 'application/json' }, capture: { secret: 'version' } });
    if (res.ok && res.data.captured === true) return true;
  } catch {
    // fall through
  }
  await api.proxy.disconnect(CREDENTIAL).catch(() => {});
  return false;
}

export const EXPIRY_HOURS = [1, 24, 168, 720];

/**
 * Makes a text Send and answers its link. `userKey` is the opened user key
 * ({ enc, mac }); the Send's own key material is random and leaves only in
 * the link's fragment, which browsers don't send to the server.
 */
export async function createTextSend(api, base, userKey, { name, text, hours, maxViews, password, now = Date.now() }) {
  if (!EXPIRY_HOURS.includes(hours)) throw new VaultError('failed', 'expiry');
  const material = randomBytes(16);
  const sendKey = await sendKeyFromMaterial(material);
  try {
    const until = new Date(now + hours * 3600 * 1000).toISOString();
    const views = Number.isInteger(maxViews) && maxViews > 0 ? maxViews : null;
    const body = {
      type: 0,
      authType: password ? 1 : 2,
      key: await encryptToEncString(material, userKey),
      name: await encryptText(name, sendKey),
      notes: null,
      text: { text: await encryptText(text, sendKey), hidden: false },
      file: null,
      maxAccessCount: views,
      expirationDate: until,
      deletionDate: until,
      password: password ? await sendPasswordHash(password, material) : null,
      disabled: false,
      hideEmail: false,
    };
    const res = await call(api, `${base}/api/sends`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    if (res.status === 401) throw new VaultError('failed', 'the vault did not accept the sign-in');
    if (!res.ok) throw new VaultError('send_refused', messageOf(res.data) || `HTTP ${res.status}`);
    const accessId = res.data.accessId || res.data.AccessId;
    if (typeof accessId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(accessId)) throw new VaultError('failed', 'no link in the answer');
    return { link: sendLink(base, accessId, material), expires: until, id: res.data.id || res.data.Id || '' };
  } finally {
    wipe(material);
    wipeKey(sendKey);
  }
}

/** Bitwarden's Send link: the web vault's address, the access id and the key in the fragment. */
export function sendLink(base, accessId, material) {
  return `${base}/#/send/${accessId}/${toB64Url(material)}`;
}

/**
 * Makes sure the person approved the vault's server for the "vault"
 * credential (the host's own dialog, once). Answers false when they did not.
 */
export async function ensureApproved(api, base) {
  const origin = originOf(base);
  const accounts = await api.proxy.accounts().catch(() => []);
  const mine = (accounts || []).find((a) => a && a.credentialId === CREDENTIAL);
  if (mine && mine.origin === origin) return true;
  if (mine) await api.proxy.disconnect(CREDENTIAL).catch(() => {});
  const result = await api.proxy.connect(CREDENTIAL, { mode: 'signin', server: origin });
  if (!result || !result.origin) return false;
  if (result.origin !== origin) {
    await api.proxy.disconnect(CREDENTIAL).catch(() => {});
    return false;
  }
  return true;
}
