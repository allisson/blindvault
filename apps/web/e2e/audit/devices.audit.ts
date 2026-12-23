// Devices, pairing, re-admission and sync in the screen audit (see seed.setup.ts): a vault alone and
// a pair of devices, each device a copy of a saved state in a context of its own.

import { type Page, expect } from '@playwright/test';

import { unlockedSign } from '../create';
import { deniedCamera } from '../camera';
import { fillPassword } from '../password';
import { RELAY, nostrRelay } from '../relay';
import { attempt, snap, test } from './lib/audit';
import { PASSWORD_A, PASSWORD_B } from './lib/env';
import { reachSas, readmitToSas, startReadmission, syncConnect } from './lib/devices';
import { reopen, unlocked } from './lib/flow';
import { L, variants } from './lib/i18n';
import {
  btn,
  checkSameNetwork,
  openAdvanced,
  openDevices,
  startScreen,
  tid,
  toList,
} from './lib/ui';

test('Devices with only this one, its name and the STUN servers', async ({ open }) => {
  const page = await unlocked(open);
  const again = async () => {
    await reopen(page)();
    await openDevices(page);
  };
  await attempt(
    ['devices-one', 'rename'],
    async () => {
      await openDevices(page);
      await snap(page, 'devices-one', 'Aparelhos-celular');
      await tid(page, 'device-rename').click();
      await expect(tid(page, 'device-rename-form')).toBeVisible();
      await snap(page, 'rename');
      await btn(page, 'Cancel').click();
    },
    again,
  );
  await attempt(['stun'], async () => {
    await btn(page, 'Pair a device').click();
    await openAdvanced(page);
    await tid(page, 'stun-open').click();
    await expect(page.getByRole('heading', { name: L('STUN servers'), level: 1 })).toBeVisible();
    await snap(page, 'stun', 'STUN');
  });
});

test('Devices with two, retiring one and the retired list', async ({ open }) => {
  const page = await unlocked(open, 'paired-a');
  await attempt(['devices-two', 'retire', 'retired-list'], async () => {
    await openDevices(page);
    await expect(tid(page, 'device')).toHaveCount(2);
    const row = tid(page, 'device').filter({ has: tid(page, 'device-more') });
    await tid(row, 'device-more').click();
    await expect(tid(row, 'device-retire')).toBeVisible();
    await snap(page, 'devices-two', 'Aparelhos');
    await tid(row, 'device-retire').click();
    await expect(tid(page, 'retire-confirm')).toBeVisible();
    await snap(page, 'retire', 'Aposentar');
    await tid(page, 'retire-confirm')
      .getByRole('button', { name: L('Retire'), exact: true })
      .click();
    await expect(tid(page, 'device')).toHaveCount(1);
    await tid(page, 'devices-retired-count').click();
    await expect(tid(page, 'retired-devices')).toBeVisible();
    await snap(page, 'retired-list', 'Aposentados');
  });
});

test('a pairing, step by step, on both devices', async ({ open }) => {
  const a = await unlocked(open);
  const b = await open();
  await attempt(
    [
      'pair-holder-1',
      'pair-holder-2',
      'pair-joiner-1',
      'pair-joiner-2',
      'pair-holder-3',
      'pair-joiner-3',
      'pair-holder-4',
      'pair-joiner-4',
    ],
    async () => {
      await reachSas(a, b, async (stage) => {
        if (stage === 'holder-1') await snap(a, 'pair-holder-1', 'Parear-1');
        if (stage === 'holder-2') await snap(a, 'pair-holder-2', 'Parear-2');
        if (stage === 'joiner-1') await snap(b, 'pair-joiner-1', 'Parear-1');
        if (stage === 'joiner-2') await snap(b, 'pair-joiner-2', 'Parear-2');
        if (stage === 'sas') {
          await snap(a, 'pair-holder-3', 'Parear-3');
          await snap(b, 'pair-joiner-3', 'Parear-3');
        }
      });
      await btn(a, 'Yes, it is the same').click();
      await btn(b, 'Yes, it is the same').click();
      await expect(tid(a, 'pairing-done')).toBeVisible({ timeout: 60_000 });
      await snap(a, 'pair-holder-4', 'Parear-4');
      await expect(unlockedSign(b)).toBeVisible({ timeout: 60_000 });
      await expect(tid(b, 'ready')).toBeVisible();
      await snap(b, 'pair-joiner-4', 'Parear-4');
    },
  );
});

test('the numbers differ', async ({ open }) => {
  const a = await unlocked(open);
  const b = await open();
  await attempt(['pair-error-sas'], async () => {
    await reachSas(a, b);
    await btn(b, 'No, it differs').click();
    await expect(tid(b, 'pairing-failed')).toBeVisible();
    await snap(b, 'pair-error-sas', 'Erro-numeros');
  });
});

test('the pairing expires while the joining device is hidden', async ({ open }) => {
  const a = await unlocked(open);
  const b = await open();
  await attempt(['pair-error-time'], async () => {
    await reachSas(a, b);
    // Fake time from now on: the hidden-app timer starts after it.
    await b.clock.install();
    await b.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await b.clock.runFor(59_000);
    await b.clock.runFor(1_000);
    await expect(tid(a, 'pairing-failed')).toBeVisible();
    await expect(a.getByRole('heading', { name: L('The pairing expired') })).toBeVisible();
    await snap(a, 'pair-error-time', 'Erro-tempo');
  });
});

test('a denied camera', async ({ open }) => {
  const b = await open(undefined, { prepare: deniedCamera });
  await attempt(['pair-error-camera'], async () => {
    await startScreen(b);
    await btn(b, 'Pair with an existing device').click();
    await fillPassword(tid(b, 'new-password'), PASSWORD_B);
    await fillPassword(tid(b, 'confirm-password'), PASSWORD_B);
    await checkSameNetwork(b);
    await btn(b, 'Continue').click();
    await expect(tid(b, 'pairing-paste')).toBeVisible({ timeout: 30_000 });
    await tid(b, 'scan-start').click();
    await expect(tid(b, 'scan-problem')).toBeVisible();
    await snap(b, 'pair-error-camera', 'Erro-camera');
  });
});

test('a pairing answered by a device that holds the vault', async ({ open }) => {
  const a = await unlocked(open);
  const b = await unlocked(open, 'restored-b', PASSWORD_B);
  await attempt(['pair-error-vault'], async () => {
    await openDevices(a);
    await btn(a, 'Pair a device').click();
    await checkSameNetwork(a);
    await fillPassword(tid(a, 'invite-password'), PASSWORD_A);
    await btn(a, 'Continue').click();
    const offer = tid(a, 'pairing-text');
    await expect(offer).not.toHaveValue('', { timeout: 30_000 });
    await startReadmission(b, false);
    await tid(b, 'pairing-paste').fill(await offer.inputValue());
    await btn(b, 'Show my response').click();
    const answer = tid(b, 'pairing-text');
    await expect(answer).not.toHaveValue('', { timeout: 30_000 });
    await tid(a, 'pairing-paste').fill(await answer.inputValue());
    await btn(a, 'Connect').click();
    await expect(tid(a, 'pairing-holds-vault')).toBeVisible({ timeout: 30_000 });
    await snap(a, 'pair-error-vault', 'Erro-cofre');
  });
});

test('a restored device re-admitted, step by step', async ({ open }) => {
  const a = await unlocked(open);
  const b = await unlocked(open, 'restored-b', PASSWORD_B);
  await attempt(['readmit-1', 'readmit-2', 'readmit-3', 'readmit-4'], async () => {
    await readmitToSas(a, b, async (stage) => {
      if (stage === 'start') await snap(a, 'readmit-1', 'Reconectar');
      if (stage === 'codes') await snap(a, 'readmit-2');
      if (stage === 'sas') await snap(a, 'readmit-3');
    });
    await btn(a, 'Yes, it is the same').click();
    await btn(b, 'Yes, it is the same').click();
    await expect(tid(a, 'readmission-done')).toBeVisible({ timeout: 60_000 });
    await snap(a, 'readmit-4');
  });
});

test('a sync, live, then ended from the other device', async ({ open }) => {
  const a = await unlocked(open, 'paired-a');
  const b = await unlocked(open, 'paired-b', PASSWORD_B);
  await attempt(['sync-1', 'sync-2', 'sync-3', 'live-sync', 'sync-ended'], async () => {
    await syncConnect(a, b, async (stage) => {
      if (stage === 'role') await snap(a, 'sync-1', 'Sincronizar');
      if (stage === 'codes') await snap(a, 'sync-2', 'Sincronizar-2');
    });
    await snap(a, 'sync-3', 'Sincronizar-3');
    await toList(a);
    // The status card, the tablet's pill or the phone's line says it is live.
    const live = variants('Live with {name}')[0]?.split('{')[0] ?? '';
    await expect(
      tid(a, 'live-sync')
        .or(tid(a, 'status-pill').filter({ hasText: live }))
        .locator('visible=true')
        .first(),
    ).toBeVisible();
    await snap(a, 'live-sync');
    await tid(b, 'sync-end').click();
    await openDevices(a);
    await expect(tid(a, 'sync-failed')).toBeVisible({ timeout: 30_000 });
    await snap(a, 'sync-ended');
  });
});

/** The bar of a live sync: the phone's line, the tablet's pill or the status card (D225, D355). */
async function liveBar(page: Page, text: string): Promise<void> {
  const live = text.split('{')[0] ?? '';
  const bar = tid(page, 'live-sync')
    .or(tid(page, 'status-pill').filter({ hasText: live }))
    .locator('visible=true')
    .first();
  await expect(bar).toContainText(live, { timeout: 60_000 });
  // The list keeps its own scroll from earlier parts, under a sticky header: back to its top.
  await bar.evaluate((el) => {
    for (let node = el.parentElement; node; node = node.parentElement) node.scrollTop = 0;
  });
}

test('automatic sync: the relay page, the bar, the rows and the result (D355)', async ({
  open,
}) => {
  // Both devices reach the Nostr relay the test serves (automatic-sync.spec.ts).
  const relay = { prepare: nostrRelay() };
  const a = await unlocked(open, 'paired-a', undefined, relay);
  const b = await unlocked(open, 'paired-b', PASSWORD_B, relay);
  const on = await attempt(
    ['relay-empty', 'relay-refused', 'relay-filled', 'relay-card-on'],
    async () => {
      await openDevices(a);
      await expect(tid(a, 'relay-open')).toHaveAttribute('data-state', 'off');
      await tid(a, 'relay-open').click();
      await expect(tid(a, 'relay-switch')).toBeDisabled();
      await snap(a, 'relay-empty');
      await tid(a, 'relay-nostr').fill('ws://relay.test/');
      await tid(a, 'relay-switch').check();
      await tid(a, 'relay-save').click();
      // The field names the problem (D355).
      await expect(tid(a, 'relay-nostr')).toHaveAttribute('aria-invalid', 'true');
      await snap(a, 'relay-refused');
      await tid(a, 'relay-nostr').fill(RELAY);
      await expect(tid(a, 'relay-switch')).toBeChecked();
      await snap(a, 'relay-filled');
      await tid(a, 'relay-save').click();
      await expect(tid(a, 'relay-open')).toHaveAttribute('data-state', 'on');
      await tid(a, 'relay-open').scrollIntoViewIfNeeded();
      await snap(a, 'relay-card-on');
    },
  );
  if (!on) return;
  await attempt(['auto-live', 'auto-devices', 'auto-ended'], async () => {
    await openDevices(b);
    await tid(b, 'relay-open').click();
    await tid(b, 'relay-nostr').fill(RELAY);
    await tid(b, 'relay-switch').check();
    await tid(b, 'relay-save').click();
    await expect(tid(b, 'relay-open')).toHaveAttribute('data-state', 'on');
    await toList(a);
    await liveBar(a, variants('Live with {name}')[0]?.split('{')[0] ?? '');
    await snap(a, 'auto-live');
    await toList(b);
    await btn(b, 'New item').click();
    await btn(b, 'Login').click();
    await tid(b, 'item-title').fill('Made on B');
    await btn(b, 'Save').click();
    await openDevices(a);
    await expect(tid(a, 'device-sync-state')).toHaveCount(1);
    await expect(tid(a, 'mesh-result')).toBeVisible({ timeout: 60_000 });
    await tid(a, 'mesh-result').scrollIntoViewIfNeeded();
    await snap(a, 'auto-devices');
    await tid(a, 'device-end').click();
    await expect(tid(a, 'device-sync-state')).toHaveCount(0, { timeout: 30_000 });
    await tid(a, 'mesh-result').scrollIntoViewIfNeeded();
    await snap(a, 'auto-ended');
  });
});
