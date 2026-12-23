// The store listings' images (docs/store-listing.md §1, D330): `pnpm --filter
// @blindvault/extension store:screenshots` writes them to docs/store/. Not part of the test run
// (playwright.config.ts): it checks nothing, it only walks the extension's screens with made-up
// data. Run it again when a screen it shows changes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { type BrowserContext, type Page } from '@playwright/test';

import { createVault, openNotices, toList } from '../../web/e2e/create.ts';
import { expect, test, withHosts } from './fixtures';

const OUT = fileURLToPath(new URL('../../../docs/store/', import.meta.url));
const ICON = readFileSync(new URL('../../web/public/icon.svg', import.meta.url), 'utf8');
const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const SCREENSHOT = { width: 1280, height: 800 };
const PROMO = { width: 440, height: 280 };
const SITE = 'https://site.test';
const BANK = 'https://bank.example';

// The passkey window needs the content scripts, which the switch of Settings › Passkeys would
// register on the user's click (passkey.spec.ts).
test.use({ extensionPackage: withHosts(['<all_urls>']) });
test.setTimeout(180_000);

const LOGINS = [
  ['Harbor Credit Union', 'ana.lima', 'https://bank.example/login'],
  ['GitHub', 'ana-lima', 'https://github.com/login'],
  ['Mail', 'ana.lima@mail.example', 'https://mail.example'],
  ['Northwind Travel', 'ana.lima', 'https://travel.example'],
] as const;

async function newLogin(host: Page, [title, username, url]: (typeof LOGINS)[number]) {
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await host.getByTestId('item-title').fill(title);
  await host.getByTestId('input-Username').fill(username);
  // One password each: a repeated one shows its warning in the shot (D361).
  await host.getByTestId('input-Password').fill(`Tulip-Orbit-5528-${title}`);
  await host.getByTestId('input-Website').fill(url);
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: title })).toBeVisible();
}

/**
 * A shot of one of the extension's small windows, set on the listing's canvas beside its caption:
 * the store takes 1280×800 only.
 */
async function compose(
  context: BrowserContext,
  shot: Buffer,
  title: string,
  text: string,
  file: string,
): Promise<void> {
  const page = await context.newPage();
  await page.setViewportSize(SCREENSHOT);
  await page.setContent(`<!doctype html>
    <style>
      body { margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
        gap: 72px; background: #18181b; color: #fafafa; font-family: system-ui, sans-serif; }
      div { max-width: 420px; }
      h1 { font-size: 44px; line-height: 1.15; margin: 0 0 20px; }
      p { font-size: 22px; line-height: 1.45; margin: 0; color: #d4d4d8; }
      img { max-height: 680px; border-radius: 12px; box-shadow: 0 24px 64px rgb(0 0 0 / 0.5); }
    </style>
    <div><h1>${title}</h1><p>${text}</p></div>
    <img src="data:image/png;base64,${shot.toString('base64')}">`);
  await page.screenshot({ path: `${OUT}${file}` });
  await page.close();
}

test('takes the store listings’ images', async ({ context, extensionId }) => {
  const host = await context.newPage();
  await host.setViewportSize(SCREENSHOT);
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  for (const login of LOGINS) {
    await newLogin(host, login);
    await toList(host);
  }

  // The vault, in the session host's tab, without the backup reminder a new vault shows.
  await openNotices(host);
  await host.getByTestId('backup-reminder').getByRole('button', { name: 'Dismiss' }).click();
  await toList(host);
  await host.getByText('Harbor Credit Union', { exact: true }).first().click();
  await expect(host.getByRole('heading', { name: 'Harbor Credit Union' })).toBeVisible();
  await expect(host.getByTestId('toast')).toHaveCount(0, { timeout: 15_000 });
  await host.screenshot({ path: `${OUT}screenshot-vault.png` });

  // The popup over the bank's sign-in page. Opened as a tab of its page, since Playwright cannot
  // click the toolbar, it would find itself as the current tab: its tab query is pointed at the
  // bank's tab, which the toolbar's click would make current.
  await context.route(`${BANK}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>bank</p>' }),
  );
  const bank = await context.newPage();
  await bank.goto(`${BANK}/login`);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 400, height: 600 });
  await popup.addInitScript((url) => {
    const tabs = (
      globalThis as unknown as {
        chrome: { tabs: { query(q: Record<string, unknown>): Promise<unknown[]> } };
      }
    ).chrome.tabs;
    const query = tabs.query.bind(tabs);
    tabs.query = (q) => (q.active && q.currentWindow ? query({ url }) : query(q));
  }, `${BANK}/*`);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByTestId('popup-items').getByText('Northwind Travel')).toBeVisible();
  await expect(popup.getByText('This page cannot be filled', { exact: false })).toHaveCount(0);
  await compose(
    context,
    await popup.getByTestId('popup').screenshot(),
    'Fill from the toolbar',
    'Pick a login for the page, or copy a user name, a password or a 2-step code. BlindVault then tries to clear the clipboard.',
    'screenshot-popup.png',
  );
  await popup.close();

  // A site's passkey request, in its confirmation window.
  await context.route(`${SITE}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>site</p>' }),
  );
  const site = await context.newPage();
  await site.goto(`${SITE}/login`);
  const window = context.waitForEvent('page', (p) => p.url().includes('/confirm.html#'));
  void site.evaluate(() =>
    navigator.credentials
      .create({
        publicKey: {
          rp: { name: 'Site' },
          user: { id: new Uint8Array([1]), name: 'ana@site.test', displayName: 'Ana' },
          challenge: new Uint8Array(32),
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        },
      })
      .catch(() => null),
  );
  const confirm = await window;
  await confirm.setViewportSize({ width: 440, height: 640 });
  await expect(confirm.getByText('ana@site.test')).toBeVisible();
  await expect(confirm.getByTestId('confirm-save')).toBeEnabled();
  await compose(
    context,
    await confirm.screenshot(),
    'Passkeys in your vault',
    'Each sign-in is confirmed in its own window, and the passkey syncs to your other devices.',
    'screenshot-passkey.png',
  );
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();

  // The small promo tile of the Chrome Web Store.
  const promo = await context.newPage();
  await promo.setViewportSize(PROMO);
  await promo.setContent(`<!doctype html>
    <style>
      body { margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
        gap: 24px; background: #18181b; color: #fafafa; font-family: system-ui, sans-serif; }
      svg { width: 112px; height: 112px; }
      h1 { font-size: 36px; margin: 0 0 8px; }
      p { font-size: 17px; line-height: 1.35; margin: 0; color: #d4d4d8; max-width: 220px; }
    </style>
    ${ICON}<div><h1>BlindVault</h1><p>Your vault, encrypted on your devices. No server.</p></div>`);
  await promo.screenshot({ path: `${OUT}promo-small.png` });
});
