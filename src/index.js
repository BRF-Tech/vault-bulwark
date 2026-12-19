// Vault for Bulwark Mail.
//
// Two buttons:
// - "Vault" in the top bar opens the web vault in a new tab, straight into
//   single sign-on when the administrator names an SSO identifier. The vault
//   refuses to be shown inside another site (frame-ancestors 'self'), so it
//   is never framed.
// - "Vault link" in the composer makes a Bitwarden Send (text) and inserts
//   its link. The master password opens the vault in the dialog's memory for
//   that one link; the access token stays on the webmail server for the one
//   request and is then forgotten. See src/lib/flow.js.

import { setApi } from './lib/host.js';
import { openUrl, readConfig, sendsUrl } from './lib/config.js';
import { errorText } from './lib/errors.js';
import { linkSnippet, localeOf } from './lib/links.js';
import { ensureApproved } from './lib/vault.js';
import { SendDialog } from './ui/send-dialog.js';

let bg = null;

export async function registerActions(api) {
  const t = api.i18n.t;
  const config = await readConfig(api);
  const configured = !!config.base;
  await api.ui.setActions('top-bar-actions', configured
    ? [{ id: 'open-vault', label: t('action.open'), icon: 'shield-lock', primary: true, static: true }]
    : []);
  await api.ui.setActions('composer-toolbar-actions', configured && config.sendLinks
    ? [{ id: 'vault-link', label: t('action.link'), icon: 'lock-share', static: true }]
    : []);
}

/** "Vault" in the top bar. */
export async function openVault(api) {
  const config = await readConfig(api);
  const url = openUrl(config);
  if (!url) {
    api.toast.info(api.i18n.t('error.not_configured'));
    return '';
  }
  await api.ui.openExternalUrl(url);
  return url;
}

/** "Vault link" in the composer: approve the server once, make the link, insert it. */
export async function insertVaultLink(api, composerId) {
  const t = api.i18n.t;
  if (typeof composerId !== 'string' || !composerId) return false;
  const config = await readConfig(api);
  if (!config.base || !config.sendLinks) {
    api.toast.info(t('error.not_configured'));
    return false;
  }
  let approved = false;
  try {
    approved = await ensureApproved(api, config.base);
  } catch (err) {
    api.toast.error(errorText(t, err));
    return false;
  }
  if (!approved) {
    api.toast.info(t('error.not_connected'));
    return false;
  }
  const result = await api.ui.openDialog({
    title: t('send.title'),
    slot: 'plugin-dialog',
    extraProps: { base: config.base, sendsUrl: sendsUrl(config) },
    width: 600,
  });
  if (!result || typeof result.link !== 'string') return false;
  const snippet = linkSnippet(t, result, localeOf(api));
  if (!snippet.html) return false;
  try {
    await api.composer.replaceSelection(composerId, { html: snippet.html });
  } catch {
    await api.composer.replaceSelection(composerId, { text: snippet.text });
  }
  api.toast.success(t('insert.done'));
  return true;
}

export async function onAction(api, { surface, actionId, context } = {}) {
  if (surface === 'top-bar-actions' && actionId === 'open-vault') {
    await openVault(api);
    return;
  }
  if (surface === 'composer-toolbar-actions' && actionId === 'vault-link') {
    await insertVaultLink(api, context && context.composerId);
  }
}

export async function activate(api) {
  bg = api;
  setApi(api);
  const refresh = () => registerActions(api).catch((err) => api.log.warn('setActions failed', err));
  await refresh();
  api.i18n.onLocaleChange(refresh);
  if (api.config && typeof api.config.onChange === 'function') api.config.onChange(refresh);
}

export const hooks = {
  onAction: (payload) => (bg ? onAction(bg, payload) : undefined),
};

export const slots = {
  'plugin-dialog': { component: SendDialog },
};
