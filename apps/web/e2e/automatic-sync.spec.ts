import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';

import { PAIRING_URL } from '../playwright.config';
import { checkSameNetwork, createVault, openSettingsPage, startScreen, toList } from './create';
import { fillPassword } from './password';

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

const RELAY = 'wss://relay.test/';
const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

/**
 * A NIP-01 relay in memory, shared by every context: `REQ` answers `EOSE` at once, since it keeps
 * nothing, and an `EVENT` goes to every subscription whose `#t` holds the event's `t` tag.
 */
function nostrRelay() {
  const subscriptions = new Map<string, { send: (frame: string) => void; topics: string[] }>();
  let next = 0;
  return async (context: BrowserContext) => {
    await context.routeWebSocket(RELAY, (ws) => {
      const link = String(next++);
      ws.onMessage((frame) => {
        const [type, ...rest] = JSON.parse(String(frame)) as [string, ...unknown[]];
        if (type === 'REQ') {
          const [subId, filter] = rest as [string, { '#t': string[] }];
          subscriptions.set(`${link}/${subId}`, {
            send: (out) => {
              ws.send(out);
            },
            topics: filter['#t'],
          });
          ws.send(JSON.stringify(['EOSE', subId]));
        } else if (type === 'EVENT') {
          const [event] = rest as [{ id: string; tags: string[][] }];
          const topic = event.tags[0]?.[1] ?? '';
          ws.send(JSON.stringify(['OK', event.id, true, '']));
          for (const [key, sub] of subscriptions) {
            if (sub.topics.includes(topic)) {
              sub.send(JSON.stringify(['EVENT', key.slice(key.indexOf('/') + 1), event]));
            }
          }
        }
      });
      ws.onClose(() => {
        for (const key of [...subscriptions.keys()]) {
          if (key.startsWith(`${link}/`)) subscriptions.delete(key);
        }
      });
    });
  };
}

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

/** A, in Settings › Devices, pairs `other` by copy/paste, which ends unlocked. */
async function pair(a: Page, other: Page) {
  await openSettingsPage(a, 'devices');
  await button(a, 'Pair a device…').click();
  await checkSameNetwork(a);
  await fillPassword(a.getByTestId('invite-password'), PASSWORD);
  await button(a, 'Continue').click();
  const offer = a.getByTestId('pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });

  await startScreen(other);
  await button(other, 'Pair with an existing device').click();
  await fillPassword(other.getByTestId('new-password'), PASSWORD);
  await fillPassword(other.getByTestId('confirm-password'), PASSWORD);
  await checkSameNetwork(other);
  await button(other, 'Continue').click();
  await other.getByTestId('pairing-paste').fill(await offer.inputValue(), { timeout: 30_000 });
  await button(other, 'Show my response').click();
  const answer = other.getByTestId('pairing-text');
  await expect(answer).not.toHaveValue('', { timeout: 30_000 });
  await a.getByTestId('pairing-paste').fill(await answer.inputValue());
  await button(a, 'Connect').click();
  await expect(a.getByTestId('pairing-sas')).toBeVisible({ timeout: 30_000 });
  await button(a, 'Yes, it is the same').click();
  await button(other, 'Yes, it is the same').click();
  await expect(other.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 60_000 });
  await expect(a.getByTestId('pairing-done')).toBeVisible({ timeout: 60_000 });
  await button(a, 'Finish').click();
}

/** Settings › Devices › Relays: the relay, the switch on, saved. */
async function turnOn(page: Page) {
  await openSettingsPage(page, 'devices');
  await expect(page.getByTestId('relay-open')).toHaveAttribute('data-state', 'off');
  await page.getByTestId('relay-open').click();
  const sw = page.getByTestId('relay-switch');
  // No relay yet: the switch waits for one.
  await expect(sw).toBeDisabled();
  await page.getByTestId('relay-nostr').fill(RELAY);
  await sw.check();
  await page.getByTestId('relay-save').click();
  await expect(page.getByTestId('relay-open')).toHaveAttribute('data-state', 'on');
}

/** The item list, past "Vault ready" that a paired device still shows (D198). */
async function list(page: Page) {
  await toList(page);
  const open = button(page, 'Open the vault');
  if (await open.isVisible()) await open.click();
}

async function newLogin(page: Page, title: string) {
  await list(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await button(page, 'Save').click();
}

test('three devices with automatic sync on converge with no code exchanged, until End (D349, D355)', async ({
  browser,
}) => {
  const relay = nostrRelay();
  const a = await device(browser, relay);
  const b = await device(browser, relay);
  const c = await device(browser, relay);
  await createVault(a, PASSWORD);
  await pair(a, b);
  await pair(a, c);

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
