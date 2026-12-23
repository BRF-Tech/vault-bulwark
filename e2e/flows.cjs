// The vault plugin in a running Bulwark, driven end to end with Playwright.
//
//   node e2e/flows.cjs <step> [light|dark] [en|tr]
//   steps: open, link, totp, wrong
//
// Environment:
//   BULWARK_URL, BULWARK_USER, BULWARK_PASSWORD_FILE  the webmail and a test mailbox
//   BULWARK_LOGIN_PATH     the password sign-in page (default /login)
//   EXPECT_OPEN            (open) the address the Vault button must open
//   VAULT_EMAIL, VAULT_PASSWORD_FILE  a TEST vault account (see account.cjs)
//   VAULT_TOTP_FILE        (totp) that account's authenticator secret
//   IGNORE_HTTPS_ERRORS=1  a test setup whose certificates come from its own CA
// Exits 1 when the step does not do what it should. Screenshots land in out/.
const { chromium } = require('playwright');
const fs = require('fs');
const { totp } = require('./totp.cjs');

const BASE = process.env.BULWARK_URL;
const USER = process.env.BULWARK_USER;
const [step = 'link', theme = 'light', lang = 'en'] = process.argv.slice(2);
const tag = `${step}-${lang}-${theme}`;
const log = (...a) => console.log(`[${tag}]`, ...a);
const LOGIN_PATH = process.env.BULWARK_LOGIN_PATH || '/login';
const IGNORE = process.env.IGNORE_HTTPS_ERRORS === '1';
// Bulwark 1.24 names the frame after the plugin, earlier versions "plugin-vault-slot".
const SLOT = '[role=dialog] iframe[title^="Vault"], [role=dialog] iframe[title="plugin-vault-slot"]';
const SECRET = `wifi: Ğüşİ-${Date.now().toString(36)} <&>`;

async function shot(page, name) {
  await page.waitForTimeout(500);
  const path = `out/${tag}-${name}.png`;
  await page.screenshot({ path });
  log('shot', path);
}

async function signIn(page) {
  const pw = fs.readFileSync(process.env.BULWARK_PASSWORD_FILE, 'utf8').trim();
  await page.goto(`${BASE}${LOGIN_PATH}`, { waitUntil: 'networkidle' });
  await page.fill('#username', USER);
  await page.fill('#password', pw);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/mail\//, { timeout: 45000 });
  log('signed in');
}

async function dialogFrame(page, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const handles = await page.$$(SLOT);
    const h = handles[handles.length - 1];
    if (h) {
      const f = await h.contentFrame();
      if (f) return f;
    }
    await page.waitForTimeout(500);
  }
  throw new Error('no vault dialog frame');
}

async function clickAction(page, name) {
  const direct = page.getByRole('button', { name, exact: false });
  for (let i = 0; i < 20 && !(await direct.count()); i += 1) await page.waitForTimeout(500);
  if (await direct.count()) {
    await direct.first().click();
    return 'button';
  }
  await page.getByRole('button', { name: /^(Options|Seçenekler|More|Diğer)/i }).last().click();
  await page.getByRole('menuitem', { name }).first().click();
  return 'menu';
}

async function openComposer(page) {
  await page.goto(`${BASE}/mail/inbox`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /^(New message|Compose|Yeni ileti|Yeni e-posta|Oluştur|Yaz)/i }).first().click();
  await page.waitForTimeout(2500);
}

async function startLink(page) {
  await openComposer(page);
  const how = await clickAction(page, /^(Vault link|Kasa bağlantısı)$/);
  log('Vault link via', how);
  // The webmail's own window, the first time: approve the vault's server.
  const approve = page.locator('[role=dialog] button[type=submit]');
  const f0 = page.locator(SLOT);
  for (let i = 0; i < 40 && !(await approve.count()) && !(await f0.count()); i += 1) await page.waitForTimeout(500);
  if (await approve.count() && !(await f0.count())) {
    await shot(page, 'approve-server');
    log('approve:', (await page.locator('[role=dialog]').last().innerText()).replace(/\s+/g, ' ').slice(0, 160));
    await approve.click();
  }
  return dialogFrame(page);
}

async function fill(f, password) {
  await f.locator('textarea').fill(SECRET);
  await f.locator('input[type=email]').fill(process.env.VAULT_EMAIL);
  await f.locator('input[type=password]').fill(password);
}

async function create(page) {
  await page.getByRole('button', { name: /^(Create link|Bağlantı oluştur)$/ }).last().click();
}

async function insertedLink(page) {
  const a = page.locator('[contenteditable=true] a[href*="/#/send/"]');
  await a.first().waitFor({ timeout: 60000 });
  return a.first().getAttribute('href');
}

/** Opens the link in a fresh browser, as a recipient would, and looks for the text. */
async function openAsRecipient(browser, link) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: IGNORE });
  const page = await ctx.newPage();
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  let found = false;
  for (let i = 0; i < 60 && !found; i += 1) {
    await page.waitForTimeout(500);
    found = await page.evaluate((s) => [...document.querySelectorAll('textarea,input')].some((e) => e.value === s) || document.body.innerText.includes(s), SECRET);
  }
  await page.screenshot({ path: `out/${tag}-recipient.png` });
  await ctx.close();
  return found;
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ignoreHTTPSErrors: IGNORE, colorScheme: theme, locale: lang === 'tr' ? 'tr-TR' : 'en-US', viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  let ok = false;
  try {
    await signIn(page);
    const password = process.env.VAULT_PASSWORD_FILE ? fs.readFileSync(process.env.VAULT_PASSWORD_FILE, 'utf8').trim() : '';
    if (step === 'open') {
      const opened = context.waitForEvent('page', { timeout: 30000 });
      await page.waitForTimeout(3000);
      await clickAction(page, /^(Vault|Kasa)$/);
      const tab = await opened;
      await tab.waitForLoadState('domcontentloaded').catch(() => {});
      const url = tab.url();
      log('opened', url);
      ok = url === process.env.EXPECT_OPEN;
    } else if (step === 'link' || step === 'totp') {
      const f = await startLink(page);
      await fill(f, password);
      await shot(page, 'dialog');
      await create(page);
      if (step === 'totp') {
        const code = f.locator('input[autocomplete=one-time-code]');
        await code.waitFor({ timeout: 60000 });
        await shot(page, 'code');
        await code.fill(totp(fs.readFileSync(process.env.VAULT_TOTP_FILE, 'utf8').trim()));
        await create(page);
      }
      const link = await insertedLink(page);
      log('link', link.replace(/\/[^/]+$/, '/<key>'));
      await shot(page, 'inserted');
      const read = await openAsRecipient(browser, link);
      log('recipient reads the text:', read);
      ok = read;
    } else if (step === 'wrong') {
      const f = await startLink(page);
      await fill(f, `${password}-wrong`);
      await create(page);
      const alert = f.getByText(/did not accept this email|bu e-posta ve ana parolayı kabul etmedi/);
      await alert.waitFor({ timeout: 60000 });
      log('says:', (await alert.innerText()).slice(0, 120));
      await shot(page, 'wrong');
      ok = true;
    }
  } catch (e) {
    log('ERROR', e.message.split('\n')[0]);
    await shot(page, 'error').catch(() => {});
  } finally {
    await browser.close();
  }
  log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
})();
