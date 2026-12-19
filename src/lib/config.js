// The administrator's settings (configSchema) and the vault addresses made from them.

/**
 * The vault's address as the plugin uses it: https, no query or fragment, no
 * trailing slash. A vault under a path (https://example.com/vault) keeps it.
 * Answers '' for anything else.
 */
export function vaultBase(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

export function originOf(base) {
  try {
    return new URL(base).origin;
  } catch {
    return '';
  }
}

export async function readConfig(api) {
  let config = {};
  try {
    config = (await api.config.get()) || {};
  } catch {
    config = {};
  }
  const identifier = typeof config.ssoIdentifier === 'string' ? config.ssoIdentifier.trim() : '';
  return {
    base: vaultBase(config.vaultUrl),
    ssoIdentifier: identifier.slice(0, 200),
    sendLinks: config.sendLinks !== false,
  };
}

/** Where "Open vault" goes: straight to single sign-on when the administrator named an identifier. */
export function openUrl(config) {
  if (!config.base) return '';
  if (config.ssoIdentifier) return `${config.base}/#/sso?identifier=${encodeURIComponent(config.ssoIdentifier)}`;
  return `${config.base}/`;
}

/** The vault's own Send page. */
export function sendsUrl(config) {
  return config.base ? `${config.base}/#/sends` : '';
}
