// The line a Send link adds to a message. The composer sanitises the HTML
// again; escaping here keeps text from becoming markup in the first place.

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The interface language of the plugin api, for dates. */
export function localeOf(api) {
  const i18n = api && api.i18n;
  return (i18n && (i18n.locale || (i18n.getLocale && i18n.getLocale()))) || 'en';
}

export function formatDate(iso, locale) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale || 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** Only https links go into a message. */
export function safeLink(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/**
 * { html, text } for a Send link. `t` is api.i18n.t, `locale` the interface
 * language for the date.
 */
export function linkSnippet(t, { link, expires, maxViews, hasPassword }, locale) {
  const href = safeLink(link);
  if (!href) return { html: '', text: '' };
  const details = [
    expires ? t('insert.until', { date: formatDate(expires, locale) }) : '',
    maxViews ? t('insert.views', { count: maxViews }) : '',
  ].filter(Boolean).join(', ');
  const note = hasPassword ? t('insert.password') : '';
  const html = [
    '<p>',
    `&#128274; <a href="${escapeHtml(href)}">${escapeHtml(t('insert.label'))}</a>`,
    details ? ` (${escapeHtml(details)})` : '',
    note ? `<br>${escapeHtml(note)}` : '',
    '</p>',
  ].join('');
  const lines = [`${t('insert.label')}: ${href}`];
  if (details) lines.push(details);
  if (note) lines.push(note);
  return { html, text: `\n${lines.join('\n')}\n` };
}
