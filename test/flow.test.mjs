import { describe, expect, it } from 'vitest';
import { fromB64Url } from '../src/lib/bytes.js';
import { sendKeyFromMaterial } from '../src/lib/crypto.js';
import { checkForm, defaultsOf, makeLink, emailCode } from '../src/lib/flow.js';
import { CREDENTIAL, DEVICE_KEY, ensureApproved, signInError } from '../src/lib/vault.js';
import { fakeApi, fakeVault, makeAccount, openEncString } from './fake.mjs';

const BASE = 'https://vault.test';
const PASSWORD = 'master pw';
const form = (over = {}) => ({ text: 'the wifi password is hunter2', name: '', hours: 168, maxViews: 0, linkPassword: '', email: 'p@example.com', password: PASSWORD, ...over });

function setup(opts = {}) {
  const account = makeAccount('p@example.com', PASSWORD, 5000);
  const vault = fakeVault(account, opts);
  const api = fakeApi({ proxy: vault.handler });
  return { account, vault, api };
}

async function openSend(link, sent, account) {
  const [, accessId, keyPart] = link.match(/#\/send\/([^/]+)\/([^/]+)$/);
  expect(accessId).toBe('AbC_d-123');
  const material = fromB64Url(keyPart);
  const userEnc = account.userKey.subarray(0, 32);
  const userMac = account.userKey.subarray(32);
  // The Send's key field holds the same material, under the user key.
  expect(openEncString(sent.key, userEnc, userMac).equals(Buffer.from(material))).toBe(true);
  const key = await sendKeyFromMaterial(material);
  return {
    name: openEncString(sent.name, Buffer.from(key.enc), Buffer.from(key.mac)).toString('utf8'),
    text: openEncString(sent.text.text, Buffer.from(key.enc), Buffer.from(key.mac)).toString('utf8'),
  };
}

describe('makeLink', () => {
  it('signs in through the proxy, makes a Send the link opens, and forgets the token', async () => {
    const { account, vault, api } = setup();
    const result = await makeLink(api, BASE, form({ maxViews: 2, name: 'wifi' }));
    expect(result.link.startsWith(`${BASE}/#/send/AbC_d-123/`)).toBe(true);
    expect(vault.state.sends).toHaveLength(1);
    const sent = vault.state.sends[0];
    expect(sent.token).toBe('token-1');
    expect(sent.body.type).toBe(0);
    expect(sent.body.maxAccessCount).toBe(2);
    expect(sent.body.password).toBeNull();
    expect(sent.body.authType).toBe(2);
    expect(Date.parse(sent.body.deletionDate) - Date.now()).toBeGreaterThan(167 * 3600 * 1000);
    expect(sent.body.expirationDate).toBe(sent.body.deletionDate);
    expect(await openSend(result.link, sent.body, account)).toEqual({ name: 'wifi', text: 'the wifi password is hunter2' });
    // The token request asked for the capture; the plugin never got the token.
    const token = api.calls('proxy.fetch').find((c) => c.args[1].endsWith('/identity/connect/token'));
    expect(token.args[2].capture).toEqual({ secret: 'access_token' });
    // Afterwards the stored secret is the vault's version string, not a token.
    expect(api.credential.secret).toBe('2026.6.0');
    // Nothing secret went into the plugin's storage: only the device id.
    const stored = api.calls('storage.set').map((c) => c.args[0]);
    expect(stored).toEqual([DEVICE_KEY]);
  });

  it('sends a Send password only as its PBKDF2 proof', async () => {
    const { vault, api } = setup();
    await makeLink(api, BASE, form({ linkPassword: 'open sesame' }));
    const body = vault.state.sends[0].body;
    expect(body.authType).toBe(1);
    expect(body.password).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(JSON.stringify(body)).not.toContain('open sesame');
  });

  it('a wrong master password says so, and makes nothing', async () => {
    const { vault, api } = setup();
    await expect(makeLink(api, BASE, form({ password: 'nope' }))).rejects.toMatchObject({ code: 'bad_password' });
    expect(vault.state.sends).toHaveLength(0);
    expect(api.credential.secret).toBe('');
  });

  it('asks for a two-step code, then signs in with it', async () => {
    const { account, vault, api } = setup({ twoFactor: { providers: [0, 1], code: '123456' } });
    const err = await makeLink(api, BASE, form()).catch((e) => e);
    expect(err.code).toBe('two_factor');
    expect(err.providers).toEqual([0, 1]);
    expect(err.emailHint).toBe('t***@example.com');
    await expect(makeLink(api, BASE, form(), { provider: 0, code: '000000' })).rejects.toMatchObject({ code: 'two_factor_code' });
    const ok = await makeLink(api, BASE, form(), { provider: 0, code: '123 456' });
    expect(await openSend(ok.link, vault.state.sends[0].body, account)).toMatchObject({ text: 'the wifi password is hunter2' });
  });

  it('asks the vault to email a code', async () => {
    const { vault, api } = setup({ twoFactor: { providers: [1], code: '1' } });
    await emailCode(api, BASE, form());
    expect(vault.state.emailed).toBe(1);
  });

  it('passes on why the vault refused the Send (a policy)', async () => {
    const { api } = setup({ sendStatus: 400, sendError: 'Due to an Enterprise Policy, you are only able to delete an existing Send.' });
    await expect(makeLink(api, BASE, form())).rejects.toMatchObject({ code: 'send_refused', detail: expect.stringContaining('Enterprise Policy') });
    expect(api.credential.secret).toBe('2026.6.0');
  });

  it('needs the vault address', async () => {
    const { api } = setup();
    await expect(makeLink(api, '', form())).rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('signInError', () => {
  it('reads the vault messages', () => {
    expect(signInError({ error_description: 'Username or password is incorrect. Try again' }).code).toBe('bad_password');
    expect(signInError({ error_description: 'Please verify your email before trying again.' }).code).toBe('verify_email');
    expect(signInError({ error_description: 'SSO sign-in is required' }).code).toBe('sso_required');
    expect(signInError({ error_description: 'This user has been disabled' }).code).toBe('account_disabled');
    expect(signInError({ TwoFactorProviders: ['7'] }).providers).toEqual([7]);
  });
});

describe('checkForm and defaults', () => {
  it('wants text, an email, a password, a known expiry and a sane view limit', () => {
    expect(checkForm(form())).toBe('');
    expect(checkForm(form({ text: ' ' }))).toBe('send.needText');
    expect(checkForm(form({ text: 'x'.repeat(1001) }))).toBe('send.tooLong');
    expect(checkForm(form({ email: 'nope' }))).toBe('send.needEmail');
    expect(checkForm(form({ password: '' }))).toBe('send.needPassword');
    expect(checkForm(form({ hours: 5 }))).toBe('send.needExpiry');
    expect(checkForm(form({ maxViews: 1.5 }))).toBe('send.badViews');
  });
  it('takes the dialog defaults from the settings', () => {
    expect(defaultsOf(fakeApi({ settings: { linkExpiry: 'expiry.1d', linkViews: 3 } }))).toEqual({ hours: 24, maxViews: 3 });
    expect(defaultsOf(fakeApi({ settings: {} }))).toEqual({ hours: 168, maxViews: 0 });
  });
});

describe('ensureApproved', () => {
  it('asks the webmail to approve the vault server once', async () => {
    const api = fakeApi({ connectResult: { connected: false, origin: 'https://vault.test' } });
    expect(await ensureApproved(api, 'https://vault.test/sub')).toBe(true);
    expect(api.calls('proxy.connect')[0].args).toEqual([CREDENTIAL, { mode: 'signin', server: 'https://vault.test' }]);
    const again = fakeApi({ accounts: [{ credentialId: CREDENTIAL, origin: 'https://vault.test', connected: true }] });
    expect(await ensureApproved(again, 'https://vault.test')).toBe(true);
    expect(again.calls('proxy.connect')).toHaveLength(0);
  });
  it('replaces an approval for another server, and refuses a different answer', async () => {
    const api = fakeApi({ accounts: [{ credentialId: CREDENTIAL, origin: 'https://old.test' }], connectResult: { origin: 'https://evil.test' } });
    expect(await ensureApproved(api, 'https://vault.test')).toBe(false);
    expect(api.calls('proxy.disconnect')).toHaveLength(2);
    const declined = fakeApi({ connectResult: { connected: false } });
    expect(await ensureApproved(declined, 'https://vault.test')).toBe(false);
  });
});
