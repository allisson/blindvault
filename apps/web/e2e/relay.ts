import { type BrowserContext, type Locator, type Page, expect } from '@playwright/test';

import { checkSameNetwork, openSettingsPage, startScreen, toList } from './create';
import { fillPassword } from './password';

/** The relay address automatic-sync.spec.ts and the screen audit serve. */
export const RELAY = 'wss://relay.test/';

/**
 * A NIP-01 relay in memory, shared by every context it is given: `REQ` answers `EOSE` at once, since
 * it keeps nothing, and an `EVENT` goes to every subscription whose `#t` holds the event's `t` tag.
 */
export function nostrRelay(): (context: BrowserContext) => Promise<void> {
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

function button(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true });
}

/** A, in Settings › Devices, pairs `other` by copy/paste, which ends unlocked; `password` is other's. */
export async function pair(a: Page, other: Page, password: string): Promise<void> {
  await openSettingsPage(a, 'devices');
  await button(a, 'Pair a device…').click();
  await checkSameNetwork(a);
  await fillPassword(a.getByTestId('invite-password'), password);
  await button(a, 'Continue').click();
  const offer = a.getByTestId('pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });

  await startScreen(other);
  // The extension's start names the same choice its own way.
  await button(other, 'Pair with an existing device')
    .or(other.getByRole('button', { name: /^Use the vault of another device/ }))
    .click();
  await fillPassword(other.getByTestId('new-password'), password);
  await fillPassword(other.getByTestId('confirm-password'), password);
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
export async function turnOn(page: Page): Promise<void> {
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
export async function list(page: Page): Promise<void> {
  await toList(page);
  const open = button(page, 'Open the vault');
  if (await open.isVisible()) await open.click();
}

export async function newLogin(page: Page, title: string): Promise<void> {
  await list(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await button(page, 'Save').click();
}
