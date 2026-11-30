// The audit's Chrome: Playwright's Chromium with a test copy of the package granting every site
// (D287), as the switch of Settings › Passkeys and the toolbar's gesture would, the test site's two
// names mapped to this computer and its certificate taken.

import { type BrowserContext, type Page, chromium } from '@playwright/test';

import { domChecks, violations } from '../../../../web/e2e/audit/lib/audit';
import { withHosts } from '../../fixtures';
import { type Driver, type Tab } from './driver';
import { FRAME_HOST, type Language, SITE_HOST } from './env';

export async function chrome(language: Language): Promise<Driver> {
  const extension = withHosts(['<all_urls>']);
  const context: BrowserContext = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    locale: language,
    ignoreHTTPSErrors: true,
    reducedMotion: 'reduce',
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      `--lang=${language}`,
      `--host-resolver-rules=MAP ${SITE_HOST} 127.0.0.1, MAP ${FRAME_HOST} 127.0.0.1`,
      '--ignore-certificate-errors',
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const pages = new Map<string, Page>();
  let next = 0;
  const add = (page: Page): Tab => {
    const tab = { id: String(next++) };
    pages.set(tab.id, page);
    return tab;
  };
  const get = (tab: Tab): Page => {
    const page = pages.get(tab.id);
    if (!page) throw new Error(`no tab ${tab.id}`);
    return page;
  };
  const visible = (tab: Tab, selector: string) =>
    get(tab).locator(selector).locator('visible=true');

  return {
    page: (path) => `chrome-extension://${id}/${path}`,
    open: async (url) => {
      const page = await context.newPage();
      await page.goto(url);
      return add(page);
    },
    openBehind: async (url, active) => {
      // Each Playwright page is a window of its own: the service worker opens the tab in the active
      // tab's window, in the background, so the popup reads that tab as the active one.
      const opened = context.waitForEvent('page', (p) => p.url() === url);
      await worker.evaluate(
        async ([target, over]) => {
          interface Tabs {
            query(q: object): Promise<{ url?: string; windowId: number }[]>;
            create(p: object): Promise<unknown>;
          }
          const tabs = (globalThis as unknown as { chrome: { tabs: Tabs } }).chrome.tabs;
          const under = (await tabs.query({})).find((t) => t.url === over);
          if (!under) throw new Error(`no tab at ${over}`);
          await tabs.create({ url: target, windowId: under.windowId, active: false });
        },
        [url, get(active).url()] as const,
      );
      const page = await opened;
      await page.waitForLoadState('load');
      return add(page);
    },
    nextWindow: (path) => {
      const opened = context.waitForEvent('page', (p) => p.url().includes(path));
      return async () => add(await opened);
    },
    reload: async (tab) => {
      await get(tab).reload();
    },
    close: async (tab) => {
      const page = get(tab);
      if (!page.isClosed()) await page.close();
      pages.delete(tab.id);
    },
    count: async (tab, selector) => {
      const page = get(tab);
      if (page.isClosed()) return 0;
      return visible(tab, selector)
        .count()
        .catch(() => 0);
    },
    click: async (tab, selector) => {
      await visible(tab, selector).first().click();
    },
    fill: async (tab, selector, text) => {
      await visible(tab, selector).first().fill(text);
    },
    run: async <T>(tab: Tab, fn: (...args: never[]) => T | Promise<T>, ...args: unknown[]) =>
      (await get(tab).evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`)) as T,
    shoot: async (tab, size, theme, file, checks) => {
      const page = get(tab);
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.locator(`html[data-theme="${theme}"]`).waitFor({ state: 'attached' });
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await page.mouse.move(0, 0);
      await page.screenshot({ path: file, animations: 'disabled' });
      const found = await violations(page);
      return checks
        ? { violations: found, checks: await page.evaluate(domChecks) }
        : { violations: found };
    },
    debug: async (tab, file) => {
      await pages
        .get(tab.id)
        ?.screenshot({ path: file })
        .catch(() => undefined);
    },
    quit: async () => {
      await context.close();
    },
  };
}
