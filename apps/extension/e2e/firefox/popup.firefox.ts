// The popup and the session host in Firefox (extension.md §4, §6, §12, D345, D346), through the
// audit's Marionette driver: Playwright cannot open a `moz-extension:` page, Marionette can once the
// page is opened from the browser's chrome. The package is the test copy granting `<all_urls>`, as
// the Chromium suite's fill tests grant their sites: no driver clicks the toolbar, the gesture that
// grants `activeTab`. The popup opened behind the site's tab reads that tab as the toolbar's would.
// `pnpm --filter @blindvault/extension test:e2e:firefox`; AUDIT_FIREFOX names the browser.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { setLanguage } from '../../../web/e2e/audit/lib/i18n';
import {
  type Driver,
  type Tab,
  button,
  pause,
  text,
  tid,
  until,
  waitFor,
} from '../audit/lib/driver';
import { SECRET } from '../audit/lib/env';
import { firefox } from '../audit/lib/firefox';
import { type Site, serveSite } from '../audit/lib/site';
import { createVault, field } from '../audit/lib/vault';

test.setTimeout(300_000);

let site: Site;
let d: Driver;

test.beforeEach(async () => {
  setLanguage('en');
  site = await serveSite();
  d = await firefox('en', mkdtempSync(join(tmpdir(), 'blindvault-firefox-')));
});

test.afterEach(async () => {
  await d.quit();
  await site.close();
});

/** Sends one message from an extension page, as the popup does. */
function send(message: object): Promise<Record<string, unknown>> {
  const api = (
    globalThis as unknown as {
      browser: { runtime: { sendMessage(m: object): Promise<Record<string, unknown>> } };
    }
  ).browser;
  return api.runtime.sendMessage(message);
}

/** A field's value, by selector. */
function valueOf(selector: string): string | undefined {
  return document.querySelector<HTMLInputElement>(selector)?.value;
}

async function value(tab: Tab, selector: string): Promise<string | undefined> {
  return d.run(tab, valueOf, selector);
}

test('with no session host, the popup shows the vault locked', async () => {
  const popup = await d.open(d.page('popup.html'));
  await waitFor(d, popup, text('BlindVault is locked'));
  expect(await d.count(popup, button('New item'))).toBe(0);
  // No session host answers: the popup reads no answer as locked (D286).
  expect(await d.run(popup, send, { v: 1, type: 'status', id: 1 })).toBeNull();
});

test('the popup’s + opens a Login with the page’s origin and host name, which then fills it (D345)', async () => {
  const host = await d.open(d.page('index.html'));
  await createVault(d, host);
  const login = await d.open(`${site.origin}/login`);

  const popup = await d.openBehind(d.page('popup.html'), login);
  await waitFor(d, popup, text('Nothing found.'));
  expect(await d.run(popup, send, { v: 1, type: 'status', id: 1 })).toEqual({
    v: 1,
    id: 1,
    ok: true,
    state: 'unlocked',
    readOnly: false,
  });
  // The popup sends a tab only: a URL beside it is refused, and opens nothing (CRYPTO-INV-033).
  expect(
    await d.run(popup, send, {
      v: 1,
      type: 'new-item',
      id: 2,
      tabId: 1,
      url: 'https://evil.example',
    }),
  ).toEqual({ v: 1, id: 2, ok: false, error: 'invalid' });
  await d.click(popup, button('New item'));

  await waitFor(d, host, button('Login'));
  await d.click(host, button('Login'));
  await waitFor(d, host, tid('item-title'));
  expect(await value(host, tid('item-title'))).toBe('site.test');
  expect(await value(host, field('Website'))).toBe(site.origin);
  expect(await value(host, field('Username'))).toBe('');
  await d.fill(host, field('Username'), 'ana.lima');
  await d.fill(host, field('Password'), SECRET);
  await d.click(host, button('Save'));
  await waitFor(d, host, `xpath=//h1[normalize-space(.)='site.test']`);

  // The new item matches the page it was started from, and fills it.
  const again = await d.openBehind(d.page('popup.html'), login);
  await waitFor(d, again, tid('popup-matches'));
  // The page's site beside the heading (D369).
  await waitFor(
    d,
    again,
    `xpath=//*[@data-testid='popup-site' and normalize-space(.)='${new URL(site.origin).host}']`,
  );
  await d.click(again, button('Fill'));
  await until(async () => (await value(login, 'input[name="pass"]')) === SECRET, 'the fill');
  expect(await value(login, 'input[name="email"]')).toBe('ana.lima');
});

test('saves the login typed on the page, once confirmed (D372)', async () => {
  const host = await d.open(d.page('index.html'));
  await createVault(d, host);
  const login = await d.open(`${site.origin}/login`);
  await d.fill(login, 'input[name="email"]', 'ana.lima');
  await d.fill(login, 'input[name="pass"]', SECRET);

  const popup = await d.openBehind(d.page('popup.html'), login);
  await waitFor(d, popup, button('Save this login'));
  await d.click(popup, button('Save this login'));
  await waitFor(d, popup, tid('popup-save'));
  // Save waits 500 ms after the question shows (D373).
  await waitFor(d, popup, `xpath=//button[normalize-space(.)='Save' and not(@disabled)]`);
  await d.click(popup, button('Save'));
  await waitFor(d, popup, text('Login saved.'));
  await waitFor(d, host, tid('row-title'));
  // The page typed in is the one the login now matches.
  const again = await d.openBehind(d.page('popup.html'), login);
  await waitFor(d, again, tid('popup-matches'));
});

test('the popup’s + on a page that cannot match opens an empty Login (D345)', async () => {
  const host = await d.open(d.page('index.html'));
  await createVault(d, host);
  // Opened as a tab of its own, the popup's active tab is its own page, an extension page.
  const popup = await d.open(d.page('popup.html'));
  await waitFor(d, popup, button('New item'));
  await d.click(popup, button('New item'));
  await waitFor(d, host, button('Login'));
  await d.click(host, button('Login'));
  await waitFor(d, host, tid('item-title'));
  await pause(300);
  expect(await value(host, tid('item-title'))).toBe('');
  expect(await value(host, field('Website'))).toBe('');
});

/** Runs in the session host: the automatic offer alone on, for its next start (§7.1). */
function offerOn(): void {
  localStorage.setItem(
    'blindvault.extension.sites',
    JSON.stringify({ passkeys: false, offer: true }),
  );
}

/** Runs in the session host: the scripts registered. */
async function registered(): Promise<string> {
  const api = (
    globalThis as unknown as {
      browser: { scripting: { getRegisteredContentScripts(): Promise<{ id: string }[]> } };
    }
  ).browser;
  return (await api.scripting.getRegisteredContentScripts()).map((s) => s.id).join();
}

/** Runs in the session host: the icon's mark over the tab of `url`. */
async function markOver(url: string): Promise<string> {
  const { tabs, action } = (
    globalThis as unknown as {
      browser: {
        tabs: { query(q: object): Promise<{ id: number; url?: string }[]> };
        action: { getBadgeText(d: { tabId: number }): Promise<string> };
      };
    }
  ).browser;
  const tab = (await tabs.query({})).find((t) => t.url === url);
  return tab ? action.getBadgeText({ tabId: tab.id }) : 'no tab';
}

/** Runs in the page: a sign-in whose button takes the form away, with no navigation. */
function singlePage(): void {
  document.body.innerHTML = `<form><input name="email" type="email"><input name="pass" type="password">
    <button type="button">Sign in</button></form>`;
  document.querySelector('button')?.addEventListener('click', () => {
    setTimeout(() => {
      document.body.textContent = 'Welcome';
    }, 700);
  });
}

test('offers by itself the login a page took, and saves it once confirmed (D372, D373)', async () => {
  const host = await d.open(d.page('index.html'));
  await d.run(host, offerOn);
  await d.reload(host);
  await createVault(d, host);
  await until(async () => (await d.run(host, registered)) === 'save', 'the save script');
  const url = `${site.origin}/login`;
  const login = await d.open(url);
  await d.run(login, singlePage);
  await d.fill(login, 'input[name="email"]', 'ana.lima');
  await d.fill(login, 'input[name="pass"]', SECRET);
  expect(await d.run(host, markOver, url)).toBe('');
  await d.click(login, button('Sign in'));
  await until(async () => (await d.run(host, markOver, url)) === '+', 'the mark');

  const popup = await d.openBehind(d.page('popup.html'), login);
  await waitFor(d, popup, tid('popup-save'));
  expect(await value(popup, 'input:not([type=radio])')).toBe('ana.lima');
  await waitFor(d, popup, `xpath=//button[normalize-space(.)='Save' and not(@disabled)]`);
  await d.click(popup, button('Save'));
  await waitFor(d, popup, text('Login saved.'));
  await waitFor(d, host, tid('row-title'));
  await until(async () => (await d.run(host, markOver, url)) === '', 'the mark cleared');
});
