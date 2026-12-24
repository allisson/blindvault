// The popup and the session host (extension.md §3, §4, §6.3, D283, D286), on Chromium with the
// unpacked package. The popup is opened as a tab of its page: Playwright cannot click the toolbar.

import { type BrowserContext, type Page, type Worker } from '@playwright/test';

import { createVault, openSettingsPage, toList } from '../../web/e2e/create.ts';
import { expect, test } from './fixtures';

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const SECRET = 'Tulip-Orbit-5528-Granite';

async function sessionHost(context: BrowserContext, extensionId: string): Promise<Page> {
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  return host;
}

async function newLogin(host: Page): Promise<void> {
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await host.getByTestId('item-title').fill('Harbor Credit Union');
  await host.getByTestId('input-Username').fill('ana.lima');
  await host.getByTestId('input-Password').fill(SECRET);
  await host.getByTestId('input-Website').fill('https://bank.example/login');
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Harbor Credit Union' })).toBeVisible();
}

async function popup(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByTestId('popup')).toBeVisible();
  return page;
}

/** A web page where the test reads the clipboard: an extension's origin cannot be granted it. */
const READER = 'https://clipboard.test/';

async function clipboardReader(context: BrowserContext): Promise<Page> {
  await context.grantPermissions(['clipboard-read'], { origin: READER });
  await context.route(READER, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>reader</title>' }),
  );
  const reader = await context.newPage();
  await reader.goto(READER);
  return reader;
}

async function clipboard(reader: Page): Promise<string> {
  await reader.bringToFront();
  return reader.evaluate(() => navigator.clipboard.readText());
}

/** Whether the session host's tab is pinned; the service worker reads no tab's URL. */
async function hostPinned(worker: Worker): Promise<boolean> {
  return worker.evaluate(async () => {
    interface Api {
      runtime: {
        getURL(path: string): string;
        getContexts(f: object): Promise<{ documentUrl?: string; tabId: number }[]>;
      };
      tabs: { query(q: object): Promise<{ id?: number }[]> };
    }
    const api = (globalThis as unknown as { chrome: Api }).chrome;
    const url = api.runtime.getURL('index.html');
    const host = (await api.runtime.getContexts({ contextTypes: ['TAB'] })).find(
      (c) => c.documentUrl === url,
    );
    const pinned = await api.tabs.query({ pinned: true });
    return host !== undefined && pinned.some((t) => t.id === host.tabId);
  });
}

test('with no session host, the popup shows the vault locked and opens one, pinned', async ({
  context,
  worker,
  extensionId,
}) => {
  const page = await popup(context, extensionId);
  await expect(page.getByRole('heading', { name: 'BlindVault is locked' })).toBeVisible();
  await expect(page.getByText('Closing the vault’s tab locks it too.')).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lock', exact: true })).toHaveCount(0);
  const opened = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open BlindVault', exact: true }).click();
  const host = await opened;
  await expect(host).toHaveURL(`chrome-extension://${extensionId}/index.html`);
  await expect.poll(() => hostPinned(worker)).toBe(true);
});

test('searches the Login items and copies a password, which the session host clears (§6.3)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const reader = await clipboardReader(context);
  const host = await sessionHost(context, extensionId);
  await openSettingsPage(host, 'locking');
  await host.getByTestId('clipboardClearSeconds').fill('10');
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByText('Saved.', { exact: true })).toBeVisible();
  await toList(host);
  await newLogin(host);

  const page = await popup(context, extensionId);
  const items = page.getByTestId('popup-items');
  await expect(items.getByText('Harbor Credit Union')).toBeVisible();
  // Under the page's matches, the list of every Login item is named (D313).
  await expect(page.getByRole('heading', { name: 'All logins' })).toBeVisible();
  // No secret travels in the list (D132, D286).
  expect(await page.content()).not.toContain(SECRET);
  await page
    .getByRole('searchbox', { name: 'Search logins, cards and identities' })
    .fill('nothing here');
  await expect(page.getByText('Nothing found.')).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Search logins, cards and identities' })
    .fill('bank.example ana');
  await expect(items.getByText('ana.lima')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'All logins' })).toHaveCount(0);
  // A search never reads a secret.
  await page.getByRole('searchbox', { name: 'Search logins, cards and identities' }).fill(SECRET);
  await expect(page.getByText('Nothing found.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search logins, cards and identities' }).fill('harbor');

  await items
    .getByRole('button', { name: 'Copy password: Harbor Credit Union', exact: true })
    .click();
  await expect(page.getByTestId('toast')).toContainText(
    /clear the clipboard in 10 s; clearing is not guaranteed/,
  );
  expect(await clipboard(reader)).toBe(SECRET);
  // The clear runs in the offscreen document, with no page of the extension in front.
  await expect.poll(() => clipboard(reader), { timeout: 20_000 }).toBe('');
  await expect(host.getByTestId('lock-state')).toHaveText('Unlocked');
});

test('lists the favorites above the other logins (D361)', async ({ context, extensionId }) => {
  const host = await sessionHost(context, extensionId);
  await newLogin(host);
  await host.getByRole('button', { name: 'Favorite', exact: true }).click();
  await expect(host.getByTestId('toast')).toHaveText('Added to favorites.');
  await toList(host);
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await host.getByTestId('item-title').fill('ACME');
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'ACME' })).toBeVisible();

  const page = await popup(context, extensionId);
  const favorites = page.getByTestId('popup-favorites');
  const others = page.getByTestId('popup-items');
  await expect(favorites.getByRole('listitem')).toHaveCount(1);
  await expect(favorites.getByText('Harbor Credit Union')).toBeVisible();
  await expect(favorites.getByRole('img', { name: 'Favorite' })).toBeVisible();
  await expect(others.getByRole('listitem')).toHaveCount(1);
  await expect(others.getByText('ACME')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Other logins/ })).toBeVisible();
  // A search is one list.
  await page.getByRole('searchbox', { name: 'Search logins, cards and identities' }).fill('harbor');
  await expect(favorites).toHaveCount(0);
  await expect(others.getByText('Harbor Credit Union')).toBeVisible();
});

test('the popup’s Lock locks the session host, and the popup then shows it locked', async ({
  context,
  extensionId,
}) => {
  const host = await sessionHost(context, extensionId);
  const page = await popup(context, extensionId);
  // Focused on opening, to search at once.
  await expect(
    page.getByRole('searchbox', { name: 'Search logins, cards and identities' }),
  ).toBeFocused();
  // The fill shortcut's row shows the keys the browser holds (D283): a package loaded from the
  // command line gets none in Playwright's Chromium, so the row is left out. The keys are read in
  // popup-client.test.ts.
  await expect(page.getByTestId('popup-shortcut')).toHaveCount(0);
  // Its 380 px hold the header's longest Lock, in Portuguese, and in English.
  await page.setViewportSize({ width: 380, height: 600 });
  for (const [language, lock] of [
    ['pt-BR', 'Bloquear'],
    ['en', 'Lock'],
  ] as const) {
    await page.evaluate((l) => {
      localStorage.setItem('blindvault.language', l);
    }, language);
    await page.reload();
    await expect(page.getByRole('button', { name: lock, exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), language).toBe(380);
  }
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(host.getByTestId('lock-state')).toHaveText('Locked');
  const again = await popup(context, extensionId);
  await expect(again.getByRole('heading', { name: 'BlindVault is locked' })).toBeVisible();
});

test('the popup’s + opens a new item in the session host (D345)', async ({
  context,
  extensionId,
}) => {
  const host = await sessionHost(context, extensionId);
  await toList(host);
  const page = await popup(context, extensionId);
  await page.getByRole('button', { name: 'New item', exact: true }).click();
  // The popup's own tab is an extension page, which prefills nothing (§5.1).
  await expect(host.getByRole('heading', { name: 'New item', exact: true })).toBeVisible();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(host.getByTestId('item-title')).toHaveValue('');
  await expect(host.getByTestId('input-Website')).toHaveValue('');
});

test('a second tab of the app leaves the answers to the session host (§3.1)', async ({
  context,
  extensionId,
}) => {
  const host = await sessionHost(context, extensionId);
  const second = await context.newPage();
  await second.goto(`chrome-extension://${extensionId}/index.html`);
  await expect(second.getByTestId('lock-state')).toHaveCount(0);
  const page = await popup(context, extensionId);
  await expect(
    page.getByRole('searchbox', { name: 'Search logins, cards and identities' }),
  ).toBeVisible();
  await expect(host.getByTestId('lock-state')).toHaveText('Unlocked');
});

test('lines up the copy icons of a list in a column per field (D331)', async ({
  context,
  extensionId,
}) => {
  const host = await sessionHost(context, extensionId);
  await newLogin(host);
  await toList(host);
  await host.getByRole('button', { name: 'New item', exact: true }).click();
  await host.getByRole('button', { name: 'Login', exact: true }).click();
  await host.getByTestId('item-title').fill('ACME');
  await host.getByTestId('input-Password').fill(SECRET);
  await host.getByTestId('add-field').click();
  await host.getByTestId('add-field-totp').click();
  await host.getByTestId('custom-label').fill('2FA');
  await host.getByTestId('input-2FA').fill('otpauth://totp/ACME:ana?secret=JBSWY3DPEHPK3PXP');
  await host.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'ACME' })).toBeVisible();

  const page = await popup(context, extensionId);
  const items = page.getByTestId('popup-items');
  const x = async (name: string) =>
    (await items.getByRole('button', { name, exact: true }).boundingBox())?.x;
  // ACME has no user name: its password stays under the other item's password.
  await expect(items.getByRole('button', { name: 'Copy code: ACME', exact: true })).toBeVisible();
  await expect(items.getByRole('button', { name: 'Copy user name: ACME' })).toHaveCount(0);
  expect(await x('Copy password: ACME')).toBe(await x('Copy password: Harbor Credit Union'));
  expect(await x('Copy user name: Harbor Credit Union')).toBeLessThan(
    (await x('Copy password: Harbor Credit Union')) ?? 0,
  );
});
