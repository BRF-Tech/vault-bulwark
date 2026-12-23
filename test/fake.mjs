// A small stand-in for the Bulwark plugin api, and a fake vault behind its
// proxy that checks the master password hash and serves a user key made with
// node's own crypto module (not the plugin's code).

import nodeCrypto from 'node:crypto';

export function fakeApi({ config = {}, settings = {}, store = new Map(), proxy, accounts = [], connectResult, dialogResult, locale = 'en' } = {}) {
  const calls = [];
  const record = (name, args) => calls.push({ name, args });
  const credential = { secret: '', connected: accounts };
  const api = {
    calls: (name) => calls.filter((c) => c.name === name),
    credential,
    i18n: {
      locale,
      t: (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
      onLocaleChange: () => {},
    },
    plugin: { settings },
    config: {
      get: async () => config,
      onChange: () => () => {},
    },
    storage: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      set: async (k, v, opts) => {
        record('storage.set', [k, v, opts]);
        store.set(k, v);
      },
      remove: async (k) => store.delete(k),
    },
    log: { warn: () => {}, info: () => {} },
    toast: {
      info: (m) => record('toast.info', [m]),
      error: (m) => record('toast.error', [m]),
      success: (m) => record('toast.success', [m]),
    },
    ui: {
      setActions: async (surface, actions) => record('ui.setActions', [surface, actions]),
      openExternalUrl: async (url) => record('ui.openExternalUrl', [url]),
      openDialog: async (opts) => {
        record('ui.openDialog', [opts]);
        return typeof dialogResult === 'function' ? dialogResult(opts) : dialogResult;
      },
    },
    composer: {
      replaceSelection: async (id, content, opts) => {
        record('composer.replaceSelection', [id, content, opts]);
        return true;
      },
    },
    proxy: {
      accounts: async () => accounts,
      connect: async (id, opts) => {
        record('proxy.connect', [id, opts]);
        return typeof connectResult === 'function' ? connectResult(id, opts) : connectResult;
      },
      disconnect: async (id) => {
        record('proxy.disconnect', [id]);
        return true;
      },
      fetch: async (id, url, init = {}) => {
        record('proxy.fetch', [id, url, init]);
        if (!proxy) throw new Error('no proxy');
        const res = await proxy(url, init, credential);
        // The webmail's capture: keep the field, drop it from the answer, and
        // hand back only { captured: false } for a refused request.
        if (init.capture) {
          const data = typeof res.body === 'string' ? JSON.parse(res.body || '{}') : res.body || {};
          if (res.status >= 200 && res.status < 300) {
            const secret = data[init.capture.secret];
            if (typeof secret === 'string' && secret) {
              credential.secret = secret;
              const rest = { ...data };
              delete rest[init.capture.secret];
              return { status: res.status, ok: true, headers: {}, body: JSON.stringify({ ...rest, captured: true }) };
            }
            return { status: res.status, ok: true, headers: {}, body: JSON.stringify({ ...data, captured: false }) };
          }
          return { status: res.status, ok: false, headers: {}, body: JSON.stringify({ captured: false }) };
        }
        return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: {}, body: typeof res.body === 'string' ? res.body : JSON.stringify(res.body || {}) };
      },
    },
  };
  return api;
}

// --- a fake vault, with node:crypto ---

const b64 = (buf) => Buffer.from(buf).toString('base64');

function encString(enc, mac, data) {
  const iv = nodeCrypto.randomBytes(16);
  const c = nodeCrypto.createCipheriv('aes-256-cbc', enc, iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  const m = nodeCrypto.createHmac('sha256', mac).update(Buffer.concat([iv, ct])).digest();
  return `2.${b64(iv)}|${b64(ct)}|${b64(m)}`;
}

export function openEncString(text, enc, mac) {
  const [, rest] = text.split(/\.(.*)/s);
  const [iv, ct, m] = rest.split('|').map((p) => Buffer.from(p, 'base64'));
  const want = nodeCrypto.createHmac('sha256', mac).update(Buffer.concat([iv, ct])).digest();
  if (!want.equals(m)) throw new Error('mac');
  const d = nodeCrypto.createDecipheriv('aes-256-cbc', enc, iv);
  return Buffer.concat([d.update(ct), d.final()]);
}

/** An account as a Bitwarden client registers it (PBKDF2). */
export function makeAccount(email, password, iterations = 5000) {
  const masterKey = nodeCrypto.pbkdf2Sync(password, email.toLowerCase(), iterations, 32, 'sha256');
  const hash = nodeCrypto.pbkdf2Sync(masterKey, password, 1, 32, 'sha256').toString('base64');
  const enc = nodeCrypto.createHmac('sha256', masterKey).update(Buffer.from('enc\x01')).digest();
  const mac = nodeCrypto.createHmac('sha256', masterKey).update(Buffer.from('mac\x01')).digest();
  const userKey = nodeCrypto.randomBytes(64);
  return { email, iterations, hash, userKey, protectedKey: encString(enc, mac, userKey) };
}

/**
 * The vault's endpoints the plugin uses. `twoFactor` is null, or
 * { providers: [0], code: '123456' }.
 */
export function fakeVault(account, { base = 'https://vault.test', twoFactor = null, sendStatus = 200, sendError = '' } = {}) {
  const state = { sends: [], tokens: 0, emailed: 0 };
  const handler = async (url, init, credential) => {
    const path = url.slice(base.length);
    if (path === '/identity/accounts/prelogin') {
      return { status: 200, body: { kdf: 0, kdfIterations: account.iterations, kdfMemory: null, kdfParallelism: null } };
    }
    if (path === '/identity/connect/token') {
      const form = new URLSearchParams(init.body);
      // Vaultwarden 2026.11 refuses every sign-in without it.
      if (!/^\d{4}\.\d+\.\d+$/.test(init.headers['Bitwarden-Client-Version'] || '')) {
        return { status: 400, body: { error: 'version_header_missing', error_description: 'No client version header found', ErrorModel: { Message: 'No client version header found' } } };
      }
      if (form.get('username') !== account.email || form.get('password') !== account.hash) {
        return { status: 400, body: { error: 'invalid_grant', error_description: 'Username or password is incorrect. Try again', ErrorModel: { Message: 'Username or password is incorrect. Try again' } } };
      }
      if (twoFactor) {
        if (!form.get('twoFactorToken')) {
          const p2 = Object.fromEntries(twoFactor.providers.map((p) => [String(p), p === 1 ? { Email: 't***@example.com' } : null]));
          return { status: 400, body: { error: 'invalid_grant', error_description: 'Two factor required.', TwoFactorProviders: twoFactor.providers.map(String), TwoFactorProviders2: p2 } };
        }
        if (form.get('twoFactorToken') !== twoFactor.code) {
          return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid TOTP code' } };
        }
      }
      state.tokens += 1;
      return { status: 200, body: { access_token: `token-${state.tokens}`, refresh_token: 'refresh', expires_in: 7200, Key: account.protectedKey, Kdf: 0, KdfIterations: account.iterations } };
    }
    if (path === '/api/two-factor/send-email-login') {
      state.emailed += 1;
      return { status: 200, body: '' };
    }
    if (path === '/api/sends') {
      if (!credential.secret.startsWith('token-')) return { status: 401, body: {} };
      if (sendStatus !== 200) return { status: sendStatus, body: { message: sendError, ErrorModel: { Message: sendError } } };
      const body = JSON.parse(init.body);
      state.sends.push({ body, token: credential.secret });
      return { status: 200, body: { id: 'send-id', accessId: 'AbC_d-123', ...body } };
    }
    if (path === '/api/config') {
      return { status: 200, body: { version: '2026.6.0', server: { name: 'Vaultwarden' } } };
    }
    return { status: 404, body: {} };
  };
  return { handler, state };
}
