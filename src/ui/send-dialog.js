// "Insert a vault link": the text to share, how long the link lives, and the
// vault account to make it with. The master password stays in this frame's
// memory for the one request and is not kept anywhere.

import { createElement as h, useEffect, useState } from 'react';
import { Alert, DialogButtons, Field, Input, Row, Select, Stack, Text, Textarea } from '@plugin-host/ui';
import hostApi from '@plugin-host';
import { EXPIRY_OPTIONS, MAX_TEXT, checkForm, defaultsOf, emailCode, hoursOf, makeLink, usableProviders } from '../lib/flow.js';
import { errorText, offersSendPage, VaultError } from '../lib/errors.js';
import { TWO_FACTOR } from '../lib/vault.js';

export const EMAIL_KEY = 'email';

export function SendDialog({ base, sendsUrl, onResult }) {
  const api = hostApi;
  const t = api.i18n.t;
  const defaults = defaultsOf(api);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState(EXPIRY_OPTIONS.find((o) => o.hours === defaults.hours).value);
  const [views, setViews] = useState(defaults.maxViews ? String(defaults.maxViews) : '');
  const [linkPassword, setLinkPassword] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [twoFactor, setTwoFactor] = useState(null);
  const [code, setCode] = useState('');
  const [stage, setStage] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api.storage.get(EMAIL_KEY).then((v) => {
      if (typeof v === 'string' && v) setEmail((cur) => cur || v);
    }).catch(() => {});
  }, []);

  const busy = !!stage;
  const form = () => ({
    text,
    name,
    hours: hoursOf(expiry),
    maxViews: views.trim() ? Number(views.trim()) : 0,
    linkPassword,
    email,
    password,
  });

  async function create() {
    setError(null);
    setNotice('');
    const f = form();
    const problem = checkForm(f);
    if (problem) {
      setError({ text: t(problem) });
      return;
    }
    if (twoFactor && !code.trim()) {
      setError({ text: t('send.needCode') });
      return;
    }
    try {
      const result = await makeLink(api, base, f, twoFactor ? { provider: twoFactor.provider, code } : null, setStage);
      await api.storage.set(EMAIL_KEY, f.email.trim()).catch(() => {});
      setPassword('');
      onResult({ link: result.link, expires: result.expires, maxViews: f.maxViews, hasPassword: !!f.linkPassword });
    } catch (err) {
      setStage('');
      if (err && err.code === 'two_factor') {
        const usable = usableProviders(err.providers || []);
        if (!usable.length) {
          setError({ text: errorText(t, new VaultError('two_factor_unsupported')), sendPage: true });
          return;
        }
        setTwoFactor({ provider: usable[0], providers: usable, emailHint: err.emailHint || '' });
        setCode('');
        return;
      }
      setError({ text: errorText(t, err), sendPage: offersSendPage(err) });
    }
  }

  async function mailCode() {
    setError(null);
    setStage('sending-code');
    try {
      await emailCode(api, base, form());
      setTwoFactor((cur) => ({ ...cur, provider: TWO_FACTOR.email }));
      setNotice(t('send.codeSent'));
    } catch (err) {
      setError({ text: errorText(t, err) });
    } finally {
      setStage('');
    }
  }

  function click(id) {
    if (id === 'create') {
      create();
      return;
    }
    if (id === 'sends') {
      api.ui.openExternalUrl(sendsUrl).catch(() => {});
      return;
    }
    if (id === 'mail-code') {
      mailCode();
      return;
    }
    setPassword('');
    onResult(null);
  }

  const expiryOptions = EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: t(o.value) }));
  const buttons = [
    { id: 'cancel', label: t('common.cancel'), variant: 'secondary', disabled: busy },
    { id: 'sends', label: t('send.openSends'), variant: 'secondary', disabled: busy || !sendsUrl },
  ];
  if (twoFactor && twoFactor.providers.includes(TWO_FACTOR.email)) {
    buttons.push({ id: 'mail-code', label: t('send.mailCode'), variant: 'secondary', disabled: busy });
  }
  buttons.push({ id: 'create', label: t('send.create'), busy, disabled: busy });

  const codeLabel = twoFactor && twoFactor.provider === TWO_FACTOR.email
    ? t('send.codeEmail', { email: twoFactor.emailHint || '-' })
    : t('send.codeApp');

  return h(Stack, { gap: 3 },
    h(Field, { label: t('send.text'), hint: t('send.textHint', { max: MAX_TEXT }) },
      h(Textarea, { value: text, rows: 4, maxLength: MAX_TEXT, disabled: busy, onChange: (e) => setText(e.target.value) })),
    h(Row, { fill: true },
      h(Field, { label: t('send.expiry') },
        h(Select, { value: expiry, options: expiryOptions, onChange: (v) => setExpiry(v), disabled: busy, block: true, 'aria-label': t('send.expiry') })),
      h(Field, { label: t('send.views'), hint: t('send.viewsHint') },
        h(Input, { type: 'number', min: 1, max: 1000, value: views, disabled: busy, onChange: (e) => setViews(e.target.value) }))),
    h(Row, { fill: true },
      h(Field, { label: t('send.name'), hint: t('send.nameHint') },
        h(Input, { value: name, maxLength: 100, disabled: busy, onChange: (e) => setName(e.target.value) })),
      h(Field, { label: t('send.linkPassword'), hint: t('send.linkPasswordHint') },
        h(Input, { value: linkPassword, maxLength: 200, autoComplete: 'off', disabled: busy, onChange: (e) => setLinkPassword(e.target.value) }))),
    h(Text, { size: 'sm' }, t('send.account')),
    h(Row, { fill: true },
      h(Field, { label: t('send.email') },
        h(Input, { type: 'email', value: email, autoComplete: 'username', disabled: busy || !!twoFactor, onChange: (e) => setEmail(e.target.value) })),
      h(Field, { label: t('send.password') },
        h(Input, { type: 'password', value: password, autoComplete: 'current-password', disabled: busy || !!twoFactor, onChange: (e) => setPassword(e.target.value) }))),
    twoFactor
      ? h(Field, { label: codeLabel },
        h(Input, { value: code, inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 12, disabled: busy, onChange: (e) => setCode(e.target.value) }))
      : null,
    h(Text, { tone: 'muted', size: 'xs' }, t('send.privacy')),
    stage ? h(Text, { size: 'xs' }, t(`stage.${stage}`)) : null,
    notice ? h(Alert, { tone: 'info' }, notice) : null,
    error ? h(Alert, { tone: 'danger' }, error.text + (error.sendPage ? ` ${t('send.trySendPage')}` : '')) : null,
    h(DialogButtons, { buttons, onClick: click }));
}
