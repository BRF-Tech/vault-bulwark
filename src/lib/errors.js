// Errors the plugin explains to the person, each with its own message.

export class VaultError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'VaultError';
    this.code = code;
    this.detail = detail || '';
  }
}

const KNOWN = new Set([
  'not_configured',
  'not_connected',
  'no_webcrypto',
  'bad_kdf',
  'unsupported_key',
  'bad_password',
  'two_factor_unsupported',
  'two_factor_code',
  'verify_email',
  'account_disabled',
  'sso_required',
  'rate_limited',
  'unreachable',
  'send_refused',
  'failed',
]);

/** The person's message for an error, in their language. */
export function errorText(t, err) {
  const code = err && KNOWN.has(err.code) ? err.code : 'failed';
  const detail = err && err.detail ? String(err.detail).slice(0, 300) : '';
  if (code === 'send_refused') return t('error.send_refused', { reason: detail || '-' });
  if (code === 'failed') return t('error.failed', { reason: detail || (err && err.message) || '-' });
  return t(`error.${code}`);
}

/** Errors after which the Send page of the vault is the way on. */
export function offersSendPage(err) {
  return !!err && ['bad_password', 'two_factor_unsupported', 'unsupported_key', 'sso_required', 'no_webcrypto', 'bad_kdf'].includes(err.code);
}
