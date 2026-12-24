// Filling from the session host (extension.md §6, D283, D287), on Chromium with a test copy of the
// package granting the test sites (`withHosts`): Playwright cannot make the gesture that grants
// `activeTab`. The messages come from the extension's own pages, the popup's and the service
// worker's, as the toolbar and the shortcut would send them. The page side of filling also runs in
// Firefox and WebKit, in apps/web/e2e/extension-fill.spec.ts.

import { type BrowserContext, type Locator, type Page, type Worker } from '@playwright/test';

import { THEMES, audit } from '../../web/e2e/axe.ts';
import { createVault } from '../../web/e2e/create.ts';
import { expect, test, withHosts } from './fixtures';

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const SECRET = 'Tulip-Orbit-5528-Granite';
const SITE = 'https://site.test';
const ADS = 'https://ads.test';

test.use({ extensionPackage: withHosts([`${SITE}/*`, `${ADS}/*`]) });

async function newLogin(host: Page, title: string, website: string, totp?: string): Promise<void> {
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await host.getByTestId('item-title').fill(title);
  await host.getByTestId('input-Username').fill('ana.lima');
  await host.getByTestId('input-Password').fill(SECRET);
  await host.getByTestId('input-Website').fill(website);
  if (totp !== undefined) {
    await host.getByTestId('add-field').click();
    await host.getByTestId('add-field-totp').click();
    await host.getByTestId('custom-label').fill('2FA');
    await host.getByTestId('input-2FA').fill(totp);
  }
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: title })).toBeVisible();
}

const CARD_FIELDS = `<input name="n" autocomplete="cc-number">
  <input name="csc" type="password" autocomplete="cc-csc">`;

/** A sign-in page, with an ad's iframe of another origin whose password field has the focus. */
async function site(context: BrowserContext): Promise<Page> {
  await context.route(/^https:\/\/(site|ads)\.test\//, (route) => {
    const url = route.request().url();
    if (url === `${SITE}/code`) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form><input name="otp" autocomplete="one-time-code"></form>
               <iframe src="${ADS}/code"></iframe>`,
      });
    }
    if (url === `${SITE}/pay`) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form>${CARD_FIELDS}
                 <input name="exp" maxlength="4" autocomplete="cc-exp"></form>
               <iframe src="${ADS}/pay"></iframe>`,
      });
    }
    if (url === `${SITE}/checkout`) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form><input name="mail" type="email" autocomplete="email">
                 <input name="line" autocomplete="address-line1">${CARD_FIELDS}
                 <input name="exp" maxlength="4" autocomplete="cc-exp"></form>`,
      });
    }
    if (url.endsWith('/sign-up')) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form><input name="who" autocomplete="name">
                 <input name="mail" type="email" autocomplete="email">
                 <input name="line" autocomplete="address-line1"></form>
               ${url.startsWith(SITE) ? `<iframe src="${ADS}/sign-up"></iframe>` : ''}`,
      });
    }
    if (url === `${ADS}/pay`) {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>${CARD_FIELDS}` });
    }
    const body = url.startsWith(ADS)
      ? '<input name="trap" type="password" autofocus><input name="otp" autocomplete="one-time-code">'
      : `<script>
           window.seen = [];
           addEventListener('submit', (e) => { seen.push('submit'); e.preventDefault(); }, true);
         </script>
         <form><input name="email" type="email"><input name="pass" type="password"></form>
         <iframe src="${ADS}/ad"></iframe>`;
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>${body}` });
  });
  const page = await context.newPage();
  await page.goto(`${SITE}/login`);
  return page;
}

async function popupPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByTestId('popup')).toBeVisible();
  return page;
}

/** The popup, opened as a tab and told that the site's tab is the active one. */
async function popupOver(context: BrowserContext, extensionId: string): Promise<Page> {
  const popup = await context.newPage();
  await popup.addInitScript((url) => {
    const { tabs } = (
      globalThis as unknown as {
        chrome: { tabs: { query(q: Record<string, unknown>): Promise<unknown[]> } };
      }
    ).chrome;
    const query = tabs.query.bind(tabs);
    tabs.query = (q) => (q.active && q.currentWindow ? query({ url }) : query(q));
  }, `${SITE}/*`);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  return popup;
}

type Answer = Record<string, unknown>;

/** Runs in the extension's page or worker. */
const sendMessage = (m: object): Promise<Answer> =>
  (
    globalThis as unknown as {
      chrome: { runtime: { sendMessage(m: object): Promise<Answer> } };
    }
  ).chrome.runtime.sendMessage(m);

/** Sends one message from an extension page, as the popup or the service worker does. */
function send(from: Page | Worker, message: object): Promise<Answer> {
  return 'goto' in from ? from.evaluate(sendMessage, message) : from.evaluate(sendMessage, message);
}

/** The site's tab, which the test copy of the package may read. */
async function siteTab(from: Page): Promise<number> {
  const id = await from.evaluate(async (site) => {
    const api = (
      globalThis as unknown as {
        chrome: { tabs: { query(q: object): Promise<{ id?: number; url?: string }[]> } };
      }
    ).chrome;
    return (await api.tabs.query({})).find((t) => t.url?.startsWith(site))?.id;
  }, SITE);
  if (id === undefined) throw new Error('no site tab');
  return id;
}

async function itemId(popup: Page, query: string): Promise<string> {
  const answer = await send(popup, { v: 1, type: 'search', id: 1, query });
  const [item] = answer.items as { itemId: string }[];
  if (!item) throw new Error(`no item for ${query}`);
  return item.itemId;
}

test('fills the matching item into the top frame, never the cross-origin iframe, and never submits', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await newLogin(host, 'Site', `${SITE}/login`);
  await newLogin(host, 'Elsewhere', 'https://other.test');
  const page = await site(context);
  const ad = page.frames().find((f) => f.url().startsWith(ADS));
  await ad?.locator('[name=trap]').focus();

  const popup = await popupPage(context, extensionId);
  const tabId = await siteTab(popup);
  const matches = await send(popup, { v: 1, type: 'matches', id: 2, tabId });
  expect(matches).toMatchObject({
    ok: true,
    site: new URL(SITE).host,
    items: [{ title: 'Site', username: 'ana.lima', url: `${SITE}/login` }],
  });
  // No secret travels in the list (D132).
  expect(JSON.stringify(matches)).not.toContain(SECRET);

  const elsewhere = await itemId(popup, 'Elsewhere');
  await expect(
    send(popup, { v: 1, type: 'fill', id: 3, tabId, itemId: elsewhere }),
  ).resolves.toEqual({ v: 1, id: 3, ok: false, error: 'no-match' });
  await expect(page.locator('[name=pass]')).toHaveValue('');

  const siteItem = await itemId(popup, 'Site');
  await expect(
    send(popup, { v: 1, type: 'fill', id: 4, tabId, itemId: siteItem }),
  ).resolves.toEqual({ v: 1, id: 4, ok: true });
  await expect(page.locator('[name=email]')).toHaveValue('ana.lima');
  await expect(page.locator('[name=pass]')).toHaveValue(SECRET);
  await expect(ad?.locator('[name=trap]') ?? page.locator('none')).toHaveValue('');
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await expect(page).toHaveURL(`${SITE}/login`);
});

test('fills the code alone on a sign-in’s second step, from the popup and the shortcut (D371)', async ({
  context,
  worker,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await newLogin(host, 'Site', `${SITE}/login`, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  await newLogin(host, 'Elsewhere', 'https://other.test', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  const page = await site(context);
  await page.goto(`${SITE}/code`);
  const ad = page.frames().find((f) => f.url().startsWith(ADS));
  if (!ad) throw new Error('no iframe');
  await ad.locator('[name=otp]').focus();
  const popup = await popupPage(context, extensionId);
  const tabId = await siteTab(popup);
  const otp = page.locator('[name=otp]');

  const elsewhere = await itemId(popup, 'Elsewhere');
  await expect(
    send(popup, { v: 1, type: 'fill', id: 2, tabId, itemId: elsewhere }),
  ).resolves.toMatchObject({ ok: false, error: 'no-match' });
  await expect(otp).toHaveValue('');

  const siteItem = await itemId(popup, 'Site');
  // The answer carries no code, only that the fill was done.
  await expect(
    send(popup, { v: 1, type: 'fill', id: 3, tabId, itemId: siteItem }),
  ).resolves.toEqual({ v: 1, id: 3, ok: true });
  await expect(otp).toHaveValue(/^\d{6}$/);
  await expect(ad.locator('[name=otp]')).toHaveValue('');

  await otp.fill('');
  await expect(send(worker, { v: 1, type: 'command-fill', id: 0, tabId })).resolves.toMatchObject({
    result: 'filled',
  });
  await expect(otp).toHaveValue(/^\d{6}$/);
  await expect(ad.locator('[name=trap]')).toHaveValue('');
});

test('the shortcut fills the one matching item, and the popup is asked otherwise', async ({
  context,
  worker,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await newLogin(host, 'Site', `${SITE}/login`);
  const page = await site(context);
  const popup = await popupPage(context, extensionId);
  const tabId = await siteTab(popup);

  // As the service worker sends it on the `fill` command.
  await expect(send(worker, { v: 1, type: 'command-fill', id: 0, tabId })).resolves.toEqual({
    v: 1,
    id: 0,
    ok: true,
    result: 'filled',
  });
  await expect(page.locator('[name=pass]')).toHaveValue(SECRET);
  // The popup may not send it.
  await expect(send(popup, { v: 1, type: 'command-fill', id: 1, tabId })).resolves.toEqual({
    v: 1,
    id: 1,
    ok: false,
    error: 'invalid',
  });

  await newLogin(host, 'Site again', `${SITE}/`);
  await expect(send(worker, { v: 1, type: 'command-fill', id: 0, tabId })).resolves.toMatchObject({
    result: 'popup',
  });
});

test('the popup over a matching page has the measures of the canvas (D369)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await newLogin(host, 'Site', `${SITE}/login`);
  const page = await site(context);
  await page.goto(`${SITE}/login?token=abc`);
  const popup = await popupOver(context, extensionId);
  // The host alone, with no path or query.
  await expect(popup.getByTestId('popup-site')).toHaveText(new URL(SITE).host);
  const width = async (at: Locator) => (await at.boundingBox())?.width;
  expect(await width(popup.getByTestId('popup'))).toBe(380);
  // The only login is above: no empty list, with its line, under it.
  await expect(popup.getByTestId('popup-matches')).toBeVisible();
  await expect(popup.getByTestId('popup-items')).toHaveCount(0);
  const row = popup.getByTestId('popup-matches').getByRole('listitem');
  expect(await width(row.locator('[aria-hidden="true"]').first())).toBe(34);
  for (const name of ['Copy user name: Site', 'Copy password: Site']) {
    expect(await width(row.getByRole('button', { name, exact: true }))).toBe(36);
  }
});

test('fills a card after the step that names the site, never the payment frame of another origin (D371)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Payment card', exact: true }).click();
  await host.getByTestId('item-title').fill('Visa');
  for (const [name, value] of [
    ['Cardholder', 'ANA LIMA'],
    ['Card number', '4242 4242 4242 4242'],
    ['Expiry', '2028-08'],
    ['Security code', '012'],
    ['PIN', '9731'],
  ] as const) {
    await host.getByTestId(`input-${name}`).fill(value);
  }
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Visa' })).toBeVisible();

  // A sign-in page declares no field of a card: the search finds the card, to copy only.
  const page = await site(context);
  const plain = await popupOver(context, extensionId);
  await expect(plain.getByText('No login matches this page.')).toBeVisible();
  await expect(plain.getByTestId('popup-cards')).toHaveCount(0);
  await plain.getByRole('searchbox').fill('visa');
  const found = plain.getByTestId('popup-items');
  await expect(found.getByText('Ending in 4242')).toBeVisible();
  await expect(found.getByRole('button', { name: /^Fill/ })).toHaveCount(0);
  await expect(found.getByRole('button', { name: /PIN/ })).toHaveCount(0);
  await plain.close();

  await page.goto(`${SITE}/pay`);
  const frame = page.frames().find((f) => f.url().startsWith(ADS));
  if (!frame) throw new Error('no iframe');
  await frame.locator('[name=n]').focus();
  const popup = await popupOver(context, extensionId);
  const fillVisa = popup.getByRole('button', { name: 'Fill: Visa', exact: true });
  await expect(popup.getByText('Nothing found.')).toHaveCount(0);
  await fillVisa.click();
  const question = popup.getByRole('heading', { name: 'Fill this card on site.test?' });
  await expect(question).toBeFocused();
  await expect(popup.getByText('Ending in 4242')).toBeVisible();
  await expect(page.locator('[name=n]')).toHaveValue('');
  expect(await popup.content()).not.toContain('4242 4242');
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(fillVisa).toBeFocused();
  await expect(page.locator('[name=n]')).toHaveValue('');

  // Without the confirmation's token, nothing is filled.
  const tabId = await siteTab(popup);
  const visa = await itemId(popup, 'visa');
  await expect(
    send(popup, { v: 1, type: 'fill', id: 5, tabId, itemId: visa }),
  ).resolves.toMatchObject({ ok: false, error: 'invalid' });

  // The popup closed on its question: the token it held no longer fills.
  const closing = await popupPage(context, extensionId);
  const asked = await send(closing, { v: 1, type: 'card-ask', id: 6, tabId, itemId: visa });
  expect(asked).toMatchObject({ ok: true, site: 'site.test', last4: '4242' });
  await closing.close();
  await expect(
    send(popup, { v: 1, type: 'fill', id: 7, tabId, itemId: visa, token: asked.token }),
  ).resolves.toMatchObject({ ok: false, error: 'invalid' });
  await expect(page.locator('[name=n]')).toHaveValue('');

  await fillVisa.click();
  await popup.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(popup.getByText('Not filled: Expiry.')).toBeVisible();
  await expect(page.locator('[name=n]')).toHaveValue('4242424242424242');
  await expect(page.locator('[name=csc]')).toHaveValue('012');
  await expect(page.locator('[name=exp]')).toHaveValue('');
  for (const name of ['n', 'csc']) await expect(frame.locator(`[name=${name}]`)).toHaveValue('');
});

test('fills an identity in one step on the site shown, never the frame of another origin (D371)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Identity', exact: true }).click();
  await host.getByTestId('item-title').fill('Personal');
  for (const [name, value] of [
    ['First name', 'Ana'],
    ['Last name', 'Lima'],
    ['Email', 'ana@example.com'],
    ['Phone', '+55 11 91234-5678'],
    ['Date of birth', '1990-05-17'],
    ['Address', 'Rua A, 1\nSão Paulo'],
  ] as const) {
    await host.getByTestId(`input-${name}`).fill(value);
  }
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Personal' })).toBeVisible();

  // A page that declares no field of an identity: the search finds it, to copy only.
  const page = await site(context);
  const plain = await popupOver(context, extensionId);
  await expect(plain.getByText('No login matches this page.')).toBeVisible();
  await expect(plain.getByTestId('popup-identities')).toHaveCount(0);
  await plain.getByRole('searchbox').fill('personal');
  const found = plain.getByTestId('popup-items');
  await expect(found.getByRole('button', { name: /^Copy/ })).toHaveCount(6);
  await expect(found.getByRole('button', { name: /^Fill/ })).toHaveCount(0);
  await plain.close();

  await page.goto(`${SITE}/sign-up`);
  const frame = page.frames().find((f) => f.url().startsWith(ADS));
  if (!frame) throw new Error('no iframe');
  await frame.locator('[name=mail]').focus();
  const popup = await popupOver(context, extensionId);
  const fillAna = popup.getByRole('button', { name: 'Fill: Personal', exact: true });
  await expect(popup.getByTestId('popup-site')).toHaveText('site.test');
  await expect(popup.getByText('Nothing found.')).toHaveCount(0);
  await expect(fillAna).toBeVisible();
  expect(await popup.content()).not.toContain('ana@example.com');
  // The six copies stay on one line beside the longer Fill of Portuguese.
  await popup.evaluate(() => {
    localStorage.setItem('blindvault.language', 'pt-BR');
  });
  await popup.reload();
  const copies = popup.getByTestId('popup-identities').getByRole('button', { name: /^Copiar/ });
  await expect(copies).toHaveCount(6);
  const tops = await copies.evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
  await popup.evaluate(() => {
    localStorage.setItem('blindvault.language', 'en');
  });
  await popup.reload();
  await expect(fillAna).toBeVisible();

  // The tab left the site the popup shows: nothing is written on the new one.
  await page.goto(`${ADS}/sign-up`);
  await fillAna.click();
  await expect(popup.getByText('The page changed before the fill.')).toBeVisible();
  await expect(page.locator('[name=mail]')).toHaveValue('');

  await page.goto(`${SITE}/sign-up`);
  await fillAna.click();
  await expect(popup.getByText('Not filled: Address.')).toBeVisible();
  await expect(page.locator('[name=who]')).toHaveValue('Ana Lima');
  await expect(page.locator('[name=mail]')).toHaveValue('ana@example.com');
  await expect(page.locator('[name=line]')).toHaveValue('');
  const inner = page.frames().find((f) => f.url().startsWith(ADS));
  if (!inner) throw new Error('no iframe');
  for (const name of ['who', 'mail']) {
    await expect(inner.locator(`[name=${name}]`)).toHaveValue('');
  }
});

/** Goes forward with Tab until `target` has the focus, as a keyboard user does. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached the target');
}

test('the cards and identities pass axe in both themes, by keyboard and by screen reader (D371)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(180_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  // Enough logins to push what is under the lists out of the popup's 600 px.
  for (let n = 1; n <= 8; n++) await newLogin(host, `Login ${String(n)}`, 'https://other.test');
  for (const [template, title, fields] of [
    [
      'Payment card',
      'Visa',
      { Cardholder: 'ANA LIMA', 'Card number': '4242 4242 4242 4242', Expiry: '2028-08' },
    ],
    ['Identity', 'Personal', { Email: 'ana@example.com', Address: 'Rua A, 1\nSão Paulo' }],
  ] as const) {
    await host.getByRole('button', { name: 'New item', exact: true }).click();
    await host.getByRole('button', { name: template, exact: true }).click();
    await host.getByTestId('item-title').fill(title);
    for (const [name, value] of Object.entries(fields)) {
      await host.getByTestId(`input-${name}`).fill(value);
    }
    await host.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(host.getByRole('heading', { name: title })).toBeVisible();
  }
  const page = await site(context);
  await page.goto(`${SITE}/checkout`);
  const popup = await popupOver(context, extensionId);
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  const main = popup.getByRole('main');
  const both = async (screen: string) => {
    for (const theme of THEMES) {
      await popup.emulateMedia({ colorScheme: theme });
      await expect(popup.locator(`html[data-theme="${theme}"]`)).toBeAttached();
      await audit(popup, `${screen}, ${theme}`);
    }
  };

  const fillVisa = popup.getByRole('button', { name: 'Fill: Visa', exact: true });
  await expect(fillVisa).toBeVisible();
  await both('the lists');
  await expect(main).toMatchAriaSnapshot(`
    - searchbox "Search logins, cards and identities"
    - heading "Cards" [level=2]
    - list:
      - listitem:
        - text: Visa Ending in 4242
        - 'button "Copy card number: Visa"'
        - 'button "Copy cardholder: Visa"'
        - 'button "Copy expiry: Visa"'
        - 'button "Fill: Visa"'
    - heading "Identities" [level=2]
    - list:
      - listitem:
        - text: Personal
        - 'button "Copy email: Personal"'
        - 'button "Copy address: Personal"'
        - 'button "Fill: Personal"'
  `);

  // The question, then its two answers; Cancel gives the focus back.
  await tabTo(popup, fillVisa);
  await popup.keyboard.press('Enter');
  const question = popup.getByRole('heading', { name: 'Fill this card on site.test?' });
  await expect(question).toBeFocused();
  await both('the confirmation');
  await expect(main).toMatchAriaSnapshot(`
    - heading "Fill this card on site.test?" [level=1]
    - text: Visa Ending in 4242
    - paragraph: /./
    - button "Cancel"
    - button "Fill"
  `);
  await popup.keyboard.press('Tab');
  await expect(popup.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await popup.keyboard.press('Enter');
  await expect(fillVisa).toBeFocused();
  await popup.keyboard.press('Enter');
  await expect(question).toBeFocused();
  await tabTo(popup, popup.getByRole('button', { name: 'Fill', exact: true }));
  await popup.keyboard.press('Enter');

  // What stayed empty is a status, announced, and in sight under a list longer than the popup.
  const status = popup.getByRole('status');
  const expiry = status.filter({ hasText: 'Not filled: Expiry.' });
  await expect(expiry).toBeInViewport({ ratio: 1 });
  await expect(fillVisa).toBeFocused();
  await both('the fields left empty');
  await tabTo(popup, popup.getByRole('button', { name: 'Fill: Personal', exact: true }));
  await popup.keyboard.press('Enter');
  await expect(status.filter({ hasText: 'Not filled: Address.' })).toBeInViewport({ ratio: 1 });
  await expect(expiry).toHaveCount(0);
  await expect(page.locator('[name=mail]')).toHaveValue('ana@example.com');
});

test('the popup over a page that cannot match says so', async ({ context, extensionId }) => {
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  // Opened as a tab, the popup's active tab is its own extension page.
  const popup = await popupPage(context, extensionId);
  await expect(popup.getByText('This page cannot be filled')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Fill', exact: true })).toHaveCount(0);
});

test('a new item from the popup opens a Login with the tab’s origin and host name (D345)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  await site(context);
  const popup = await popupPage(context, extensionId);
  const tabId = await siteTab(popup);
  // The popup sends the tab only: a URL beside it is refused, and opens nothing.
  await expect(
    send(popup, { v: 1, type: 'new-item', id: 5, tabId, url: 'https://evil.test' }),
  ).resolves.toEqual({ v: 1, id: 5, ok: false, error: 'invalid' });
  await expect(send(popup, { v: 1, type: 'new-item', id: 6, tabId })).resolves.toEqual({
    v: 1,
    id: 6,
    ok: true,
  });
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(host.getByTestId('item-title')).toHaveValue('site.test');
  await expect(host.getByTestId('input-Website')).toHaveValue(SITE);
  await expect(host.getByTestId('input-Username')).toHaveValue('');
  await host.getByTestId('input-Password').fill(SECRET);
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'site.test' })).toBeVisible();
  // The new item matches the page it was started from.
  await expect(send(popup, { v: 1, type: 'matches', id: 7, tabId })).resolves.toMatchObject({
    ok: true,
    items: [{ title: 'site.test', url: SITE }],
  });
});
