// Two devices through the screens: a pairing, a re-admission and a sync, the steps the audit
// stops at taking a hook, so each run captures the stage it names.

import { type Page, expect } from '@playwright/test';

import { fillPassword } from '../../password';
import { PASSWORD_A, PASSWORD_B } from './env';
import { btn, checkSameNetwork, openDevices, startScreen, tid } from './ui';

export type Stage = 'holder-1' | 'holder-2' | 'joiner-1' | 'joiner-2' | 'sas';

const SAS = /^\d{3} \d{3}$/;

/**
 * A, unlocked, invites; B, with no vault, joins; A connects: both show the numbers. `hook` runs at
 * each stage before the next step, for the audit to capture it.
 */
export async function reachSas(
  a: Page,
  b: Page,
  hook: (stage: Stage) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  await openDevices(a);
  await btn(a, 'Pair a device…').click();
  await expect(tid(a, 'wizard-step')).toBeVisible();
  await hook('holder-1');
  await checkSameNetwork(a);
  await fillPassword(tid(a, 'invite-password'), PASSWORD_A);
  await btn(a, 'Continue').click();
  const offer = tid(a, 'pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });
  await hook('holder-2');

  await startScreen(b);
  await btn(b, 'Pair with an existing device').click();
  await expect(tid(b, 'new-password')).toBeVisible();
  await hook('joiner-1');
  await fillPassword(tid(b, 'new-password'), PASSWORD_B);
  await fillPassword(tid(b, 'confirm-password'), PASSWORD_B);
  await checkSameNetwork(b);
  await btn(b, 'Continue').click();
  await tid(b, 'pairing-paste').fill(await offer.inputValue(), { timeout: 30_000 });
  await btn(b, 'Show my response').click();
  const answer = tid(b, 'pairing-text');
  await expect(answer).not.toHaveValue('', { timeout: 30_000 });
  await hook('joiner-2');
  await tid(a, 'pairing-paste').fill(await answer.inputValue());
  await btn(a, 'Connect').click();
  await expect(tid(a, 'pairing-sas')).toHaveText(SAS, { timeout: 30_000 });
  await expect(tid(b, 'pairing-sas')).toHaveText(SAS, { timeout: 30_000 });
  await hook('sas');
}

export type ReadmitStage = 'start' | 'codes' | 'sas';

/** Settings › Devices › Re-admit a device…, same network only; `first` shows its text first. */
export async function startReadmission(
  page: Page,
  first: boolean,
  hook: (stage: 'start') => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  await openDevices(page);
  await btn(page, 'Re-admit a device…').click();
  await expect(tid(page, 'readmit-device')).toBeVisible();
  await hook('start');
  await checkSameNetwork(tid(page, 'readmit-device'));
  await tid(page, first ? 'readmission-first' : 'readmission-paste').click();
  await tid(page, 'readmission-continue').click();
}

/** `a` shows its text, `b` pastes it and answers, `a` connects: both show the same numbers. */
export async function readmitToSas(
  a: Page,
  b: Page,
  hook: (stage: ReadmitStage) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  await startReadmission(a, true, () => hook('start'));
  const offer = tid(a, 'pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });
  await hook('codes');
  await startReadmission(b, false);
  await tid(b, 'pairing-paste').fill(await offer.inputValue());
  await btn(b, 'Show my response').click();
  const answer = tid(b, 'pairing-text');
  await expect(answer).not.toHaveValue('', { timeout: 30_000 });
  await tid(a, 'pairing-paste').fill(await answer.inputValue());
  await btn(a, 'Connect').click();
  await expect(tid(a, 'pairing-sas')).toHaveText(SAS, { timeout: 30_000 });
  await expect(tid(b, 'pairing-sas')).toHaveText(SAS, { timeout: 30_000 });
  await hook('sas');
}

/** Connects the two devices of a pair from Devices, A showing its code first. */
export async function syncConnect(
  a: Page,
  b: Page,
  hook: (stage: 'role' | 'codes') => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  await openDevices(a);
  await openDevices(b);
  await tid(a, 'device-sync').click();
  const syncA = tid(a, 'sync');
  await expect(syncA).toBeVisible();
  await hook('role');
  await checkSameNetwork(syncA);
  await tid(syncA, 'sync-first').click();
  await tid(syncA, 'sync-continue').click();
  const offer = tid(syncA, 'pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });
  await hook('codes');
  await tid(b, 'device-sync').click();
  const syncB = tid(b, 'sync');
  await checkSameNetwork(syncB);
  await tid(syncB, 'sync-read').click();
  await tid(syncB, 'sync-continue').click();
  await tid(syncB, 'pairing-paste').fill(await offer.inputValue());
  await btn(b, 'Show my answer').click();
  const answer = tid(syncB, 'pairing-text');
  await expect(answer).not.toHaveValue('', { timeout: 30_000 });
  await tid(syncA, 'pairing-paste').fill(await answer.inputValue());
  await btn(a, 'Connect').click();
  await expect(tid(a, 'sync-done')).toBeVisible({ timeout: 60_000 });
  await expect(tid(b, 'sync-done')).toBeVisible({ timeout: 60_000 });
}
