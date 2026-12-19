// Installs vault.zip as an admin plugin, enabled and turned on for everyone,
// and sets its admin settings.
//   BULWARK_URL, BULWARK_ADMIN_PASSWORD_FILE
//   PLUGIN_ZIP           default vault.zip; "-" installs nothing and only applies PLUGIN_CONFIG
//   PLUGIN_CONFIG        JSON of admin settings, e.g. {"vaultUrl":"https://vault.example.com"};
//                        "" removes one
//   PLUGINS_POLICY=1     also turns plugins on in Bulwark's policy (a fresh setup)
//   ADMIN_STATE_FILE     keeps the admin session between runs (Bulwark allows 5
//                        admin sign-ins per address in 15 minutes)
//   IGNORE_HTTPS_ERRORS=1  a test setup whose certificates come from its own CA
const { request } = require('playwright');
const fs = require('fs');

const BASE = process.env.BULWARK_URL;
const STATE = process.env.ADMIN_STATE_FILE;
const ID = 'vault';

async function signedIn(api) {
  const probe = await api.get('/api/admin/plugins');
  if (probe.ok()) return true;
  const password = fs.readFileSync(process.env.BULWARK_ADMIN_PASSWORD_FILE, 'utf8').trim();
  const auth = await api.post('/api/admin/auth', { data: { password } });
  console.log('admin auth', auth.status());
  return auth.ok();
}

async function plugins(api) {
  const body = await (await api.get('/api/admin/plugins')).json().catch(() => ({}));
  return Array.isArray(body) ? body : (body.plugins || []);
}

(async () => {
  const api = await request.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { Origin: BASE },
    ignoreHTTPSErrors: process.env.IGNORE_HTTPS_ERRORS === '1',
    ...(STATE && fs.existsSync(STATE) ? { storageState: STATE } : {}),
  });
  if (!(await signedIn(api))) process.exit(1);
  if (STATE) {
    await api.storageState({ path: STATE });
    fs.chmodSync(STATE, 0o600);
  }
  if (process.env.PLUGINS_POLICY === '1') {
    const policy = await (await api.get('/api/admin/policy')).json();
    if (!policy.features || policy.features.pluginsEnabled !== true) {
      policy.features = { ...(policy.features || {}), pluginsEnabled: true };
      const put = await api.put('/api/admin/policy', { data: policy });
      console.log('policy plugins on', put.status());
      if (!put.ok()) process.exit(1);
    }
  }
  console.log('plugins before', (await plugins(api)).map((p) => `${p.id}@${p.version}:${p.enabled ? 'on' : 'off'}`).join(', ') || '-');
  if (process.env.PLUGIN_ZIP !== '-') {
    const res = await api.post('/api/admin/plugins', {
      multipart: { file: { name: 'vault.zip', mimeType: 'application/zip', buffer: fs.readFileSync(process.env.PLUGIN_ZIP || 'vault.zip') } },
    });
    console.log('install', res.status(), (await res.text()).slice(0, 300));
    if (!res.ok()) process.exit(1);
    const patch = await api.patch('/api/admin/plugins', { data: { id: ID, enabled: true, forceEnabled: true } });
    console.log('enable', patch.status(), (await patch.text()).slice(0, 200));
  }
  for (const [key, value] of Object.entries(JSON.parse(process.env.PLUGIN_CONFIG || '{}'))) {
    const res = value === ''
      ? await api.delete(`/api/admin/plugins/${ID}/config`, { data: { key } })
      : await api.put(`/api/admin/plugins/${ID}/config`, { data: { key, value } });
    console.log('config', key, value === '' ? '(removed)' : value, res.status());
    if (!res.ok()) process.exit(1);
  }
  const p = (await plugins(api)).find((x) => x.id === ID);
  console.log('vault now', p ? JSON.stringify({ version: p.version, enabled: p.enabled, forceEnabled: p.forceEnabled, status: p.status }) : 'missing');
  await api.dispose();
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
