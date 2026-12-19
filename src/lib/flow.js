// "Insert a vault link": from what the person typed to a Send link.
//
// The master password is turned into the master key and the password hash in
// this frame. The hash signs in (the proxy keeps the token), the master key
// opens the user key, the user key encrypts the Send's key, and the token is
// forgotten. Keys are wiped when done; nothing is stored.

import { wipe } from './bytes.js';
import { deriveMasterKey, kdfFrom, masterPasswordHash, openUserKey, wipeKey } from './crypto.js';
import { VaultError } from './errors.js';
import { EXPIRY_HOURS, TWO_FACTOR, createTextSend, deviceId, forgetToken, prelogin, sendEmailCode, signIn } from './vault.js';

export const MAX_TEXT = 1000;
export const MAX_NAME = 100;

export const EXPIRY_OPTIONS = [
  { value: 'expiry.1h', hours: 1 },
  { value: 'expiry.1d', hours: 24 },
  { value: 'expiry.7d', hours: 168 },
  { value: 'expiry.30d', hours: 720 },
];

export function hoursOf(value) {
  const hit = EXPIRY_OPTIONS.find((o) => o.value === value || String(o.hours) === String(value));
  return hit ? hit.hours : 168;
}

/** The person's defaults from Settings > Plugins. */
export function defaultsOf(api) {
  const s = (api.plugin && api.plugin.settings) || {};
  const views = Number(s.linkViews);
  return {
    hours: hoursOf(s.linkExpiry),
    maxViews: Number.isInteger(views) && views > 0 && views <= 1000 ? views : 0,
  };
}

/** What is wrong with the form, as a translation key, or ''. */
export function checkForm(form) {
  if (!form.text || !form.text.trim()) return 'send.needText';
  if (form.text.length > MAX_TEXT) return 'send.tooLong';
  if (!/^[^\s@]+@[^\s@]+$/.test((form.email || '').trim())) return 'send.needEmail';
  if (!form.password) return 'send.needPassword';
  if (!EXPIRY_HOURS.includes(form.hours)) return 'send.needExpiry';
  if (form.maxViews && !(Number.isInteger(form.maxViews) && form.maxViews > 0 && form.maxViews <= 1000)) return 'send.badViews';
  return '';
}

/** The methods of two-step login the plugin can do, in the order it offers them. */
export function usableProviders(providers) {
  return [TWO_FACTOR.authenticator, TWO_FACTOR.email].filter((p) => providers.includes(p));
}

async function keys(api, base, form) {
  const kdf = kdfFrom(await prelogin(api, base, form.email));
  const masterKey = await deriveMasterKey(form.password, form.email, kdf);
  const hash = await masterPasswordHash(masterKey, form.password);
  return { masterKey, hash };
}

/**
 * Signs in, makes the Send and answers { link, expires }. Throws
 * TwoFactorRequired when the account wants a code: call again with
 * `twoFactor: { provider, code }`.
 */
export async function makeLink(api, base, form, twoFactor, onStage = () => {}) {
  if (!base) throw new VaultError('not_configured');
  onStage('unlocking');
  const device = await deviceId(api);
  const { masterKey, hash } = await keys(api, base, form);
  let userKey = null;
  try {
    onStage('signing-in');
    const protectedKey = await signIn(api, base, { email: form.email, hash, device, twoFactor });
    userKey = await openUserKey(protectedKey, masterKey);
  } finally {
    wipe(masterKey);
  }
  try {
    onStage('creating');
    return await createTextSend(api, base, userKey, {
      name: (form.name || '').trim().slice(0, MAX_NAME) || 'Bulwark Mail',
      text: form.text,
      hours: form.hours,
      maxViews: form.maxViews || 0,
      password: form.linkPassword || '',
    });
  } finally {
    wipeKey(userKey);
    await forgetToken(api, base);
  }
}

/** Has the vault email a two-step login code. */
export async function emailCode(api, base, form) {
  const device = await deviceId(api);
  const { masterKey, hash } = await keys(api, base, form);
  wipe(masterKey);
  await sendEmailCode(api, base, { email: form.email, hash, device });
}
