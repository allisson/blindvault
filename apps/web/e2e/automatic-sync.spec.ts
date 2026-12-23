import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';

import { PAIRING_URL } from '../playwright.config';
import { createVault, openSettingsPage } from './create';
import { RELAY, list, newLogin, nostrRelay, pair, turnOn } from './relay';

// Playwright keeps a context opened by hand until its browser exits, so memory grows test by test.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((c) => c.close())));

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
    await expect(page.getByTestId('live-sync')).toContainText('Live with', {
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

  await a.getByTestId('live-sync-show').click();
  await a.getByTestId('device-end').first().click();
  await expect(a.getByTestId('live-sync')).toHaveCount(0);
  await newLogin(a, 'After End');
  await list(b);
  await expect(button(b, 'After End')).toHaveCount(0);
});

const MQTT = 'wss://mqtt.test/mqtt';

/**
 * Every WebSocket a context opens, to any address, answered by the test so none leaves, and every
 * http(s) request to a host other than the app's.
 */
function watch() {
  const sockets: string[] = [];
  const requests: string[] = [];
  let open = 0;
  return {
    sockets,
    requests,
    open: () => open,
    attach: async (context: BrowserContext) => {
      context.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol.startsWith('http') && url.origin !== PAIRING_URL) requests.push(url.href);
      });
      await context.routeWebSocket(
        () => true,
        (ws) => {
          sockets.push(ws.url());
          open++;
          ws.onClose(() => {
            open--;
          });
        },
      );
    },
  };
}

test('with automatic sync off, no request leaves for any relay (D349)', async ({ browser }) => {
  const watchA = watch();
  const watchB = watch();
  const a = await device(browser, watchA.attach);
  const b = await device(browser, watchB.attach);
  await createVault(a, PASSWORD);
  await pair(a, b, PASSWORD);

  // Both relays written, the switch left off.
  await openSettingsPage(a, 'devices');
  await a.getByTestId('relay-open').click();
  await a.getByTestId('relay-nostr').fill(RELAY);
  await a.getByTestId('relay-mqtt').fill(MQTT);
  await a.getByTestId('relay-save').click();
  await expect(a.getByTestId('relay-open')).toHaveAttribute('data-state', 'off');
  await newLogin(b, 'Made on B');
  // Past the adapters' first reconnection, at 5 s: a mailbox would have opened a socket by now.
  await a.waitForTimeout(6_000);
  expect(watchA.sockets).toEqual([]);
  expect(watchB.sockets).toEqual([]);

  // On, A reaches both relays, which shows the watch sees them; off again, it closes every socket
  // and opens no other.
  await openSettingsPage(a, 'devices');
  await a.getByTestId('relay-open').click();
  await a.getByTestId('relay-switch').check();
  await a.getByTestId('relay-save').click();
  await expect(a.getByTestId('relay-open')).toHaveAttribute('data-state', 'on');
  await expect.poll(() => [...new Set(watchA.sockets)].sort()).toEqual([MQTT, RELAY].sort());
  await a.getByTestId('relay-open').click();
  await a.getByTestId('relay-switch').uncheck();
  await a.getByTestId('relay-save').click();
  await expect(a.getByTestId('relay-open')).toHaveAttribute('data-state', 'off');
  await expect.poll(() => watchA.open()).toBe(0);
  const opened = watchA.sockets.length;
  await a.waitForTimeout(6_000);
  expect(watchA.sockets).toHaveLength(opened);
  expect(watchB.sockets).toEqual([]);
  expect([...watchA.requests, ...watchB.requests]).toEqual([]);
});

test('Test relays tests each address typed, on the press only, and shows each result (D360)', async ({
  browser,
}) => {
  const refusing = 'wss://refusing.test/';
  const sockets: string[] = [];
  let open = 0;
  // A relay that sends each event back, and one that takes the subscription and refuses every
  // event, as a paid one does.
  const serve =
    (url: string, onEvent: (event: { id: string }, subId: unknown) => unknown[]) =>
    async (context: BrowserContext) => {
      await context.routeWebSocket(url, (ws) => {
        sockets.push(url);
        open++;
        ws.onClose(() => {
          open--;
        });
        let subId: unknown;
        ws.onMessage((frame) => {
          const [type, second] = JSON.parse(String(frame)) as [string, unknown];
          if (type === 'REQ') {
            subId = second;
            ws.send(JSON.stringify(['EOSE', subId]));
          }
          if (type === 'EVENT') ws.send(JSON.stringify(onEvent(second as { id: string }, subId)));
        });
      });
    };
  const page = await device(browser, async (context) => {
    await serve(RELAY, (event, subId) => ['EVENT', subId, event])(context);
    await serve(refusing, (event) => ['OK', event.id, false, 'restricted: sign up to write'])(
      context,
    );
  });
  // The Relays page shows where the manual sync is offered: with a peer (D355).
  const other = await device(browser, () => Promise.resolve());
  await createVault(page, PASSWORD);
  await pair(page, other, PASSWORD);
  await openSettingsPage(page, 'devices');
  await page.getByTestId('relay-open').click();
  await page.getByTestId('relay-nostr').fill(`${RELAY}\n${refusing}\nws://plain.test/`);
  await expect(page.getByTestId('relay-results')).toHaveCount(0);
  expect(sockets).toEqual([]);

  await page.getByTestId('relay-test').click();
  const results = page.getByTestId('relay-result');
  await expect(results).toHaveCount(3);
  await expect(results.nth(0)).toHaveAttribute('data-result', 'works', { timeout: 15_000 });
  await expect(results.nth(1)).toHaveAttribute('data-result', 'refused', { timeout: 15_000 });
  await expect(results.nth(1)).toContainText('restricted: sign up to write');
  await expect(results.nth(2)).toHaveAttribute('data-result', 'invalid');
  await expect(results.nth(2)).toContainText('is not a relay: write a wss:// address.');
  // The address refused by the rules opened nothing; the others one connection each.
  expect([...sockets].sort()).toEqual([RELAY, refusing].sort());
  // Each test closes its connection once its result is known.
  await expect.poll(() => open).toBe(0);

  // A line changed loses its result; nothing was saved.
  await page.getByTestId('relay-nostr').fill(`${RELAY}\n${refusing}x`);
  await expect(results).toHaveCount(1);
  await page.getByTestId('relay-cancel').click();
  await expect(page.getByTestId('relay-open')).toHaveAttribute('data-state', 'off');
});
