// The automatic save offer (extension.md §6.5, D372, D373), on Chromium: the save script in a site's
// frames, the service worker's relay, the icon's mark and the popup. The test copy of the package grants
// `<all_urls>` in its manifest (`withHosts`), as the switch of Settings › Save logins would on the user's
// click, so the session host registers the script at start (§7.1).

import { type BrowserContext, type Page, type Worker } from '@playwright/test';

import { THEMES, audit } from '../../web/e2e/axe.ts';
import { createVault } from '../../web/e2e/create.ts';
import { expect, test, withHosts } from './fixtures';

const VAULT_PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const TYPED = 'Tulip-Orbit-5528-Granite';
const SITE = 'https://site.test';
const ADS = 'https://ads.test';

test.use({ extensionPackage: withHosts(['<all_urls>']) });

const FORM = (action: string) =>
  `<form action="${action}"><input name="email" type="email"><input name="pass" type="password">
   <button type="button" id="show" onclick="this.form.pass.type='text'">Show</button>
   <button>Sign in</button></form>`;

const PAGES: Readonly<Record<string, string>> = {
  '/login': `${FORM('/home')}<iframe src="${ADS}/ad"></iframe>`,
  // The site refuses the login: the same form again.
  '/wrong': FORM('/wrong'),
  // A single page: the button's script takes the form away, with no navigation.
  '/app': `<div id="app"><input name="email" type="email"><input name="pass" type="password">
    <button onclick="setTimeout(() => { app.textContent = 'Welcome'; }, 700)">Sign in</button></div>`,
  // The account's page: the same form again, empty, once it changed the password (D379).
  '/account': `<form action="/account"><input name="old" type="password">
    <input name="new" type="password" autocomplete="new-password"><button>Change</button></form>`,
  '/home': '<p>Welcome</p>',
};

async function serve(context: BrowserContext): Promise<void> {
  await context.route(/^https:\/\/(site|ads)\.test\//, async (route) => {
    const url = new URL(route.request().url());
    // A slow answer: the old page and its field stay on the screen meanwhile.
    if (url.pathname === '/home') await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>${
        url.origin === ADS
          ? '<form><input name="trap" type="password"><button>Go</button></form>'
          : (PAGES[url.pathname] ?? '')
      }`,
    });
  });
}

/** The session host, unlocked, with the automatic offer alone on and its script registered. */
async function host(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await page.evaluate(() => {
    localStorage.setItem(
      'blindvault.extension.sites',
      JSON.stringify({ passkeys: false, offer: true }),
    );
  });
  await page.reload();
  await createVault(page, VAULT_PASSWORD);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const api = (
          globalThis as unknown as {
            chrome: { scripting: { getRegisteredContentScripts(): Promise<{ id: string }[]> } };
          }
        ).chrome;
        return (await api.scripting.getRegisteredContentScripts()).map((s) => s.id);
      }),
    )
    .toEqual(['save']);
  return page;
}

/** The mark on the icon over the site's tab. */
function mark(worker: Worker): Promise<string> {
  return worker.evaluate(async (url) => {
    const { tabs, action } = (
      globalThis as unknown as {
        chrome: {
          tabs: { query(q: object): Promise<{ id: number }[]> };
          action: { getBadgeText(d: { tabId: number }): Promise<string> };
        };
      }
    ).chrome;
    const [tab] = await tabs.query({ url });
    return tab ? action.getBadgeText({ tabId: tab.id }) : 'no tab';
  }, `${SITE}/*`);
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
  await popup.setViewportSize({ width: 380, height: 640 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  return popup;
}

async function signIn(page: Page, path: string, password = TYPED): Promise<void> {
  await page.goto(`${SITE}${path}`);
  await page.locator('[name=email]').fill('ana@site.test');
  await page.locator('[name=pass]').click();
  await page.keyboard.type(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const QUESTION = 'Save the login of site.test?';

test('offers the login once the site took it, and saves it only when confirmed (D372)', async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(120_000);
  await serve(context);
  const vault = await host(context, extensionId);
  const page = await context.newPage();
  await signIn(page, '/login');
  // The page's answer is slow: nothing is offered while its field is still there.
  expect(await mark(worker)).toBe('');
  await expect(page.getByText('Welcome')).toBeVisible();
  await expect.poll(() => mark(worker)).toBe('+');
  // The browser clears a tab's mark on a new page: it comes back.
  await page.goto(`${SITE}/home?next`);
  await expect.poll(() => mark(worker)).toBe('+');
  await expect(vault.getByTestId('row-title')).toHaveCount(0);

  const popup = await popupOver(context, extensionId);
  await expect(popup.getByRole('heading', { name: QUESTION })).toBeFocused();
  await expect(popup.getByLabel('Username')).toHaveValue('ana@site.test');
  expect(await popup.content()).not.toContain(TYPED);
  await popup.getByRole('button', { name: 'Show password' }).click();
  await expect(popup.getByTestId('save-password')).toHaveText(TYPED);
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup.getByTestId('toast')).toHaveText('Login saved.');
  await expect(vault.getByTestId('row-title')).toHaveText('site.test');
  await expect.poll(() => mark(worker)).toBe('');
  await popup.close();

  // The same login again makes no offer; a changed password in a page with no navigation does.
  await signIn(page, '/app');
  await expect(page.getByText('Welcome')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await mark(worker)).toBe('');
  await signIn(page, '/app', `${TYPED}-2`);
  await expect.poll(() => mark(worker)).toBe('+');
});

test('offers nothing for a refused login, a shown password, an ad’s frame or a locked vault (D372)', async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(120_000);
  await serve(context);
  const vault = await host(context, extensionId);
  const page = await context.newPage();
  const quiet = async (ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      expect(await mark(worker)).toBe('');
      await page.waitForTimeout(250);
    }
  };
  await signIn(page, '/wrong');
  await quiet(6500);

  await page.goto(`${SITE}/login`);
  await page.locator('[name=pass]').click();
  await page.keyboard.type(TYPED);
  await page.locator('#show').click();
  await quiet(1500);

  await page.goto(`${SITE}/login`);
  const ad = page.frameLocator('iframe');
  await ad.locator('[name=trap]').click();
  await page.keyboard.type('typed-in-the-ad');
  await ad.getByRole('button', { name: 'Go' }).click();
  await quiet(1500);

  const popup = await popupOver(context, extensionId);
  await popup.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(vault.getByTestId('unlock-password')).toBeVisible();
  await page.bringToFront();
  await signIn(page, '/login');
  await expect(page.getByText('Welcome')).toBeVisible();
  await quiet(1500);
});

test('offers a changed password when the page shows its form again, empty (D379)', async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(60_000);
  await serve(context);
  await host(context, extensionId);
  const page = await context.newPage();
  await page.goto(`${SITE}/account`);
  await page.locator('[name=old]').fill('old-one');
  await page.locator('[name=new]').fill(TYPED);
  await page.getByRole('button', { name: 'Change' }).click();
  await expect.poll(() => mark(worker)).toBe('+');
  await expect(page.locator('[name=new]')).toHaveValue('');
});

test('“Do not offer on this site” ends it there, until Settings takes the site out (D372)', async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(120_000);
  await serve(context);
  const vault = await host(context, extensionId);
  const page = await context.newPage();
  await signIn(page, '/app');
  await expect.poll(() => mark(worker)).toBe('+');
  const popup = await popupOver(context, extensionId);
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  await expect(popup.getByRole('heading', { name: QUESTION })).toBeFocused();
  await expect(popup.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  for (const theme of THEMES) {
    await popup.emulateMedia({ colorScheme: theme });
    await expect(popup.locator(`html[data-theme="${theme}"]`)).toBeAttached();
    await audit(popup, `the automatic offer, ${theme}`);
  }
  const closed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: 'Do not offer on this site' }).click();
  await closed;
  await expect.poll(() => mark(worker)).toBe('');

  await signIn(page, '/app');
  await expect(page.getByText('Welcome')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await mark(worker)).toBe('');

  await vault.bringToFront();
  await vault.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await vault.getByTestId('settings-saveLogins').click();
  await expect(vault.getByTestId('save-logins-switch')).toBeChecked();
  await expect(vault.getByTestId('save-refused')).toContainText(SITE);
  await vault.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of THEMES) {
    await vault.emulateMedia({ colorScheme: theme });
    await expect(vault.locator(`html[data-theme="${theme}"]`)).toBeAttached();
    await audit(vault, `Settings › Save logins, ${theme}`);
  }
  await vault.getByRole('button', { name: `Offer again: ${SITE}` }).click();
  await expect(vault.getByTestId('save-refused')).toHaveCount(0);
  await expect(vault.getByRole('heading', { name: 'Sites with no offer' })).toBeFocused();

  await page.bringToFront();
  await signIn(page, '/app');
  await expect.poll(() => mark(worker)).toBe('+');
});

test('the popup opens by itself, and closes on the first letter typed, the offer kept (D373)', async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(60_000);
  await serve(context);
  const vault = await host(context, extensionId);
  /** The browser's own popup, from the vault's tab, which shares its origin: how many, after `key`. */
  const popups = (key?: string) =>
    vault.evaluate((typed) => {
      const { extension } = (
        globalThis as unknown as {
          chrome: { extension: { getViews(q: object): Window[] } };
        }
      ).chrome;
      const views = extension.getViews({ type: 'popup' });
      if (typed !== undefined) {
        views[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: typed }));
      }
      return views.filter((v) => v.document.querySelector('[data-testid=popup-save]')).length;
    }, key);
  const page = await context.newPage();
  await signIn(page, '/app');
  await expect.poll(() => popups()).toBe(1);
  // A key that types nothing leaves it open, for the keyboard to reach its buttons.
  for (const key of ['Tab', 'Shift', 'ArrowDown']) await popups(key);
  await page.waitForTimeout(300);
  expect(await popups()).toBe(1);
  await popups('7');
  await expect.poll(() => popups()).toBe(0);
  expect(await mark(worker)).toBe('+');

  const popup = await popupOver(context, extensionId);
  await expect(popup.getByRole('heading', { name: QUESTION })).toBeFocused();
  // Opened by the user, it stays on the keys typed.
  await popup.keyboard.press('a');
  await expect(popup.getByRole('heading', { name: QUESTION })).toBeVisible();
});
