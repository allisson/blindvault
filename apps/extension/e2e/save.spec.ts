// "Save this login" (extension.md §6.5, D372), on Chromium with a test copy of the package granting the
// test sites (`withHosts`), as in fill.spec.ts. What a read takes from a page also runs in Firefox
// and WebKit, in apps/web/e2e/extension-fill.spec.ts.

import { type BrowserContext, type Page } from '@playwright/test';

import { THEMES, audit } from '../../web/e2e/axe.ts';
import { createVault } from '../../web/e2e/create.ts';
import { expect, test, withHosts } from './fixtures';

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const FIRST = 'Tulip-Orbit-5528-Granite';
const SECOND = 'Maple-Comet-7731-Basalt';
const SITE = 'https://site.test';
const ADS = 'https://ads.test';

test.use({ extensionPackage: withHosts([`${SITE}/*`, `${ADS}/*`]) });

/** A sign-in page, with an ad's iframe of another origin that asks for a password too. */
async function site(context: BrowserContext): Promise<Page> {
  await context.route(/^https:\/\/(site|ads)\.test\//, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: route.request().url().startsWith(ADS)
        ? '<!doctype html><input name="trap" type="password">'
        : `<!doctype html><form><input name="email" type="email"><input name="pass" type="password">
           </form><iframe src="${ADS}/ad"></iframe>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(`${SITE}/login`);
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
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  return popup;
}

test('saves a new login, then its changed password, each only once confirmed (D372)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  const page = await site(context);
  const ad = page.frames().find((f) => f.url().startsWith(ADS));
  await ad?.locator('[name=trap]').fill('typed-in-the-ad');

  let popup = await popupOver(context, extensionId);
  const start = (p: Page) => p.getByRole('button', { name: 'Save this login', exact: true });
  const save = (p: Page) => p.getByRole('button', { name: 'Save', exact: true });
  // Only the ad's frame holds a password: nothing to save.
  await expect(popup.getByText('No login matches this page.')).toBeVisible();
  await expect(start(popup)).toHaveCount(0);

  await page.locator('[name=email]').fill('ana@site.test');
  await page.locator('[name=pass]').fill(FIRST);
  await popup.reload();
  await start(popup).click();
  const title = popup.getByRole('heading', { name: 'Save the login of site.test?' });
  await expect(title).toBeFocused();
  await expect(popup.getByLabel('Username')).toHaveValue('ana@site.test');
  await expect(popup.getByTestId('save-password')).not.toContainText(FIRST);
  expect(await popup.content()).not.toContain(FIRST);
  await popup.getByRole('button', { name: 'Show password' }).click();
  await expect(popup.getByTestId('save-password')).toHaveText(FIRST);

  // Declined, nothing is written.
  await popup.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(popup.getByRole('searchbox')).toBeFocused();
  await expect(popup.getByTestId('popup-items')).toHaveCount(0);

  await start(popup).click();
  await popup.getByLabel('Username').fill('ana.lima');
  await save(popup).click();
  await expect(popup.getByTestId('toast')).toHaveText('Login saved.');
  await expect(popup.getByTestId('popup-matches')).toContainText('ana.lima');
  // The vault's tab shows it at once, and the page is untouched.
  await expect(host.getByTestId('row-title')).toHaveText('site.test');
  await expect(page.locator('[name=pass]')).toHaveValue(FIRST);
  await expect(page).toHaveURL(`${SITE}/login`);
  await popup.close();

  await page.locator('[name=email]').fill('ana.lima');
  popup = await popupOver(context, extensionId);
  await start(popup).click();
  await expect(popup.getByText('This login is already in the vault.')).toBeVisible();

  await page.locator('[name=pass]').fill(SECOND);
  await start(popup).click();
  await expect(popup.getByRole('radio', { name: 'site.test' })).toBeChecked();
  await expect(popup.getByText('Only the password changes.')).toBeVisible();
  await save(popup).click();
  await expect(popup.getByTestId('toast')).toHaveText('Password updated.');
  await expect(popup.getByTestId('popup-matches').getByRole('listitem')).toHaveCount(1);

  // The previous password stays in the item's history (D6).
  await host.bringToFront();
  await host.getByTestId('row-title').click();
  await expect(host.getByRole('heading', { name: 'site.test' })).toBeVisible();
  await host.getByRole('button', { name: 'History', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'History of site.test' })).toBeVisible();
});

test('the save question passes axe in both themes, by keyboard and by screen reader (D372)', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const host = await context.newPage();
  await host.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(host, PASSWORD);
  for (const user of ['ana', 'bia']) {
    await host.getByRole('button', { name: 'New item', exact: true }).click();
    await host.getByRole('button', { name: 'Login', exact: true }).click();
    await host.getByTestId('item-title').fill(`Site of ${user}`);
    await host.getByTestId('input-Username').fill(user);
    await host.getByTestId('input-Password').fill(FIRST);
    await host.getByTestId('input-Website').fill(SITE);
    await host.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(host.getByRole('heading', { name: `Site of ${user}` })).toBeVisible();
  }
  const page = await site(context);
  // With no user name and two logins, only the user can tell which one it is.
  await page.locator('[name=pass]').fill(SECOND);
  const popup = await popupOver(context, extensionId);
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  const both = async (screen: string) => {
    for (const theme of THEMES) {
      await popup.emulateMedia({ colorScheme: theme });
      await expect(popup.locator(`html[data-theme="${theme}"]`)).toBeAttached();
      await audit(popup, `${screen}, ${theme}`);
    }
  };
  const start = popup.getByRole('button', { name: 'Save this login', exact: true });
  await expect(start).toBeVisible();
  await both('the list with Save this login');
  await popup.keyboard.press('Tab');
  await expect(start).toBeFocused();
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('heading', { level: 1 })).toBeFocused();
  const save = popup.getByRole('button', { name: 'Save', exact: true });
  await expect(popup.getByRole('main')).toMatchAriaSnapshot(`
    - heading "Save the login of site.test?" [level=1]
    - group "Save in":
      - radio "Site of ana"
      - radio "Site of bia"
      - radio "A new login"
    - button "Show password"
    - button "Not now"
    - button "Save" [disabled]
  `);
  await popup.waitForTimeout(700);
  await expect(save).toBeDisabled();
  await both('the question with no login chosen');

  await popup.keyboard.press('Tab');
  await popup.keyboard.press('Space');
  await expect(popup.getByRole('radio', { name: 'Site of ana' })).toBeChecked();
  await expect(save).toBeEnabled();
  await both('an update');
  await popup.getByRole('radio', { name: 'A new login' }).check();
  await expect(popup.getByLabel('Username')).toHaveValue('');
  await popup.getByRole('button', { name: 'Show password' }).click();
  await expect(popup.getByTestId('save-password')).toHaveText(SECOND);
  await both('a new login with its password shown');
  // Save waits again each time the popup takes the focus, as it may while the user clicks.
  await popup.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await save.isDisabled()).toBe(true);
  await expect(save).toBeEnabled();
});
