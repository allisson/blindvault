import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';

import { PAIRING_URL } from '../playwright.config';
import { createVault, openSettingsPage } from './create';
import { list, newLogin, nostrRelay, pair, turnOn } from './relay';

// Automatic sync (D349, D355) between three installations, each in its own browser context, over a
// Nostr relay the test serves through `routeWebSocket`: A creates the vault and pairs B and C by
// copy/paste, then each turns automatic sync on in Settings › Devices › Relays, with no code
// exchanged; the bar names the connected peers, an item made on one reaches the other two, and End
// ends every automatic session.

// Creation and the two pairings each run Argon2id at about 1 s (D9); the sessions offer on coming
// online, which gathers ICE candidates with the stored STUN servers.
test.setTimeout(300_000);

test.beforeEach(({ browserName }) => {
  // As sync.spec.ts: WebKit on the Linux runner does not connect over mDNS names (D203).
  test.skip(
    browserName === 'webkit' && process.platform === 'linux',
    'WebKit on Linux does not connect over mDNS names only',
  );
});

// Firefox gathers no ICE candidate on `localhost` (playwright.config.ts).
test.use({ baseURL: PAIRING_URL });

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function device(browser: Browser, relay: (context: BrowserContext) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await relay(context);
  const page = await context.newPage();
  await page.goto('/');
  return page;
}

test('three devices with automatic sync on converge with no code exchanged, until End (D349, D355)', async ({
  browser,
}) => {
  const relay = nostrRelay();
  const a = await device(browser, relay);
  const b = await device(browser, relay);
  const c = await device(browser, relay);
  await createVault(a, PASSWORD);
  await pair(a, b, PASSWORD);
  await pair(a, c, PASSWORD);

  // A wrong relay says why, and saves nothing.
  await openSettingsPage(a, 'devices');
  await a.getByTestId('relay-open').click();
  await a.getByTestId('relay-nostr').fill('ws://relay.test/');
  await a.getByTestId('relay-switch').check();
  await a.getByTestId('relay-save').click();
  await expect(a.getByTestId('relay')).toContainText('is not a relay: write a wss:// address.');
  await a.getByTestId('relay-cancel').click();

  for (const page of [a, b, c]) await turnOn(page);
  for (const page of [a, b, c]) {
    await expect(page.getByTestId('live-sync')).toContainText('Automatic sync with', {
      timeout: 60_000,
    });
  }
  // Each peer's row says so.
  await expect(a.getByTestId('device-sync-state')).toHaveCount(2, { timeout: 60_000 });

  await newLogin(b, 'Made on B');
  for (const page of [a, c]) {
    await list(page);
    await expect(button(page, 'Made on B')).toBeVisible({ timeout: 60_000 });
  }
  // Devices adds up every automatic merge since the unlock.
  await openSettingsPage(c, 'devices');
  await expect(c.getByTestId('mesh-result')).toContainText('Merged. Added: 1.');

  await a.getByTestId('live-sync-end').click();
  await expect(a.getByTestId('live-sync')).toHaveCount(0);
  await newLogin(a, 'After End');
  await list(b);
  await expect(button(b, 'After End')).toHaveCount(0);
});
