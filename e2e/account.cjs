// Makes a throwaway account on a TEST vault (signups open), the way a
// Bitwarden client registers one, and can turn on authenticator two-step login.
// Never point it at a vault with real accounts.
//
//   node e2e/account.cjs <vault url> <email> <password file> [totp secret out file]
//
// NODE_EXTRA_CA_CERTS trusts a test setup's own CA.
const crypto = require('crypto');
const fs = require('fs');
const { totp } = require('./totp.cjs');

const [base, email, passwordFile, totpOut] = process.argv.slice(2);
if (!base || !email || !passwordFile) {
  console.error('usage: account.cjs <vault url> <email> <password file> [totp out]');
  process.exit(2);
}
const password = fs.readFileSync(passwordFile, 'utf8').trim();
const ITER = 600000;
const b64 = (b) => Buffer.from(b).toString('base64');

function encString(enc, mac, data) {
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-cbc', enc, iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  const m = crypto.createHmac('sha256', mac).update(Buffer.concat([iv, ct])).digest();
  return `2.${b64(iv)}|${b64(ct)}|${b64(m)}`;
}

const masterKey = crypto.pbkdf2Sync(password, email.toLowerCase(), ITER, 32, 'sha256');
const hash = b64(crypto.pbkdf2Sync(masterKey, password, 1, 32, 'sha256'));
const stretchEnc = crypto.createHmac('sha256', masterKey).update('enc\x01').digest();
const stretchMac = crypto.createHmac('sha256', masterKey).update('mac\x01').digest();
const userKey = crypto.randomBytes(64);
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pub = publicKey.export({ type: 'spki', format: 'der' });
const priv = privateKey.export({ type: 'pkcs8', format: 'der' });

async function post(path, body, token, method = 'POST') {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}

(async () => {
  const body = {
    email, name: 'Plugin test', masterPasswordHash: hash, masterPasswordHint: null,
    key: encString(stretchEnc, stretchMac, userKey), kdf: 0, kdfIterations: ITER,
    keys: { publicKey: b64(pub), encryptedPrivateKey: encString(userKey.subarray(0, 32), userKey.subarray(32), priv) },
  };
  let reg = await post('/api/accounts/register', body);
  if (reg.status === 404) reg = await post('/identity/accounts/register', body);
  if (reg.status === 404) {
    // Newer vaults: ask for a verification token (a vault without mail hands
    // it back at once), then finish the registration with it.
    const start = await post('/identity/accounts/register/send-verification-email', { email, name: body.name, receiveMarketingEmails: false });
    const token = typeof start.json === 'string' ? start.json : start.text.trim();
    if (start.status !== 200 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
      console.log('send-verification-email', start.status);
      process.exit(1);
    }
    reg = await post('/identity/accounts/register/finish', { ...body, emailVerificationToken: token });
  }
  console.log('register', reg.status, reg.status === 200 ? '' : reg.text.slice(0, 200));
  if (reg.status !== 200 && !/already exists|registered/i.test(reg.text)) process.exit(1);
  if (!totpOut) return;
  const form = new URLSearchParams({
    grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'cli',
    deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'account.cjs',
  });
  const tok = await fetch(`${base}/identity/connect/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Bitwarden-Client-Version': '2026.11.0' }, body: form });
  const t = await tok.json();
  if (!t.access_token) { console.log('login', tok.status, JSON.stringify(t).slice(0, 200)); process.exit(1); }
  const get = await post('/api/two-factor/get-authenticator', { masterPasswordHash: hash }, t.access_token);
  const j = get.json || {};
  const secret = j.key || j.Key || (j.authenticator && j.authenticator.key);
  if (!secret) { console.log('get-authenticator', get.status); process.exit(1); }
  const on = await post('/api/two-factor/authenticator', { key: secret, token: totp(secret), masterPasswordHash: hash, userVerificationToken: j.userVerificationToken }, t.access_token);
  console.log('authenticator on', on.status, on.status === 200 ? '' : on.text.slice(0, 200));
  if (on.status !== 200) process.exit(1);
  fs.writeFileSync(totpOut, secret, { mode: 0o600 });
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });

