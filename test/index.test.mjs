import { describe, expect, it } from 'vitest';
import { insertVaultLink, openVault, registerActions } from '../src/index.js';
import { openUrl, sendsUrl, vaultBase } from '../src/lib/config.js';
import { linkSnippet } from '../src/lib/links.js';
import { fakeApi } from './fake.mjs';

describe('config', () => {
  it('keeps https vault addresses, with a path, without the trailing slash', () => {
    expect(vaultBase('https://vault.example.com/')).toBe('https://vault.example.com');
    expect(vaultBase(' https://example.com/vault/#/login ')).toBe('https://example.com/vault');
    expect(vaultBase('http://vault.example.com')).toBe('');
    expect(vaultBase('https://u:p@vault.example.com')).toBe('');
    expect(vaultBase('vault.example.com')).toBe('');
  });
  it('opens single sign-on when there is an identifier, the start page otherwise', () => {
    expect(openUrl({ base: 'https://v.test', ssoIdentifier: 'brf org' })).toBe('https://v.test/#/sso?identifier=brf%20org');
    expect(openUrl({ base: 'https://v.test', ssoIdentifier: '' })).toBe('https://v.test/');
    expect(sendsUrl({ base: 'https://v.test' })).toBe('https://v.test/#/sends');
  });
});

describe('buttons', () => {
  it('shows nothing until the administrator sets the address', async () => {
    const api = fakeApi({ config: {} });
    await registerActions(api);
    expect(api.calls('ui.setActions').map((c) => c.args)).toEqual([['top-bar-actions', []], ['composer-toolbar-actions', []]]);
  });
  it('shows Vault, and Vault link unless turned off', async () => {
    const api = fakeApi({ config: { vaultUrl: 'https://vault.test' } });
    await registerActions(api);
    const [top, composer] = api.calls('ui.setActions').map((c) => c.args);
    expect(top[1].map((a) => a.id)).toEqual(['open-vault']);
    expect(composer[1].map((a) => a.id)).toEqual(['vault-link']);
    const off = fakeApi({ config: { vaultUrl: 'https://vault.test', sendLinks: false } });
    await registerActions(off);
    expect(off.calls('ui.setActions')[1].args[1]).toEqual([]);
  });
  it('Vault opens the vault in a new tab, into SSO when configured', async () => {
    const api = fakeApi({ config: { vaultUrl: 'https://vault.test', ssoIdentifier: 'brf' } });
    expect(await openVault(api)).toBe('https://vault.test/#/sso?identifier=brf');
    expect(api.calls('ui.openExternalUrl')[0].args[0]).toBe('https://vault.test/#/sso?identifier=brf');
  });
});

describe('Vault link', () => {
  const result = { link: 'https://vault.test/#/send/AbC/xyz', expires: '2026-12-26T12:00:00.000Z', maxViews: 2, hasPassword: true };

  it('approves the server, opens the dialog and inserts the link where the cursor is', async () => {
    const api = fakeApi({
      config: { vaultUrl: 'https://vault.test' },
      connectResult: { origin: 'https://vault.test' },
      dialogResult: result,
    });
    expect(await insertVaultLink(api, 'c1')).toBe(true);
    const dialog = api.calls('ui.openDialog')[0].args[0];
    expect(dialog.extraProps).toEqual({ base: 'https://vault.test', sendsUrl: 'https://vault.test/#/sends' });
    const [id, content] = api.calls('composer.replaceSelection')[0].args;
    expect(id).toBe('c1');
    expect(content.html).toContain('href="https://vault.test/#/send/AbC/xyz"');
  });

  it('does nothing when the person does not approve the server or closes the dialog', async () => {
    const declined = fakeApi({ config: { vaultUrl: 'https://vault.test' }, connectResult: { connected: false } });
    expect(await insertVaultLink(declined, 'c1')).toBe(false);
    expect(declined.calls('ui.openDialog')).toHaveLength(0);
    const closed = fakeApi({ config: { vaultUrl: 'https://vault.test' }, connectResult: { origin: 'https://vault.test' }, dialogResult: null });
    expect(await insertVaultLink(closed, 'c1')).toBe(false);
    expect(closed.calls('composer.replaceSelection')).toHaveLength(0);
  });

  it('the inserted line escapes text and takes only https links', () => {
    const t = (k, v) => (k === 'insert.label' ? 'Link <b>' : `${k}${v ? JSON.stringify(v) : ''}`);
    const s = linkSnippet(t, result, 'en');
    expect(s.html).toContain('Link &lt;b&gt;');
    expect(s.html).toContain('insert.password');
    expect(s.text).toContain('https://vault.test/#/send/AbC/xyz');
    expect(linkSnippet(t, { ...result, link: 'javascript:alert(1)' }, 'en').html).toBe('');
  });
});
