import { type Page, expect, test } from '@playwright/test';

import {
  answerConfirmation,
  backButton,
  createVault,
  openNotices,
  openSettingsPage,
  toList,
} from './create';

// Creation, the proof of the user and the new password each derive Argon2id at about 1 s (D9).
test.setTimeout(240_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const WRONG = 'quartz-lantern-velvet-harbor-9215';
const NEW_PASSWORD = 'meadow-copper-signal-anchor-3071';
const SECRET = 'Tulip-Orbit-5528-Granite';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function newLogin(page: Page, title: string) {
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await page.getByTestId('input-Password').fill(SECRET);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}

test('re-founds the vault: warnings, proof, new phrase and password, and only the live items carried over (D28, D72, D187)', async ({
  page,
}) => {
  const logged: string[] = [];
  page.on('console', (message) => logged.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logged.push(`pageerror: ${String(error.stack ?? error)}`));
  await page.goto('/');
  const oldWords = await createVault(page, PASSWORD);
  await newLogin(page, 'ACME');
  await newLogin(page, 'Discarded');
  await button(page, 'More actions').click();
  await button(page, 'Move to trash').click();
  await openSettingsPage(page, 'recovery');
  const before = (await page.getByTestId('recovery-current').textContent()) ?? '';
  await backButton(page).click();
  await page.getByTestId('settings-refound').click();

  // The row opens the Risk zone with the cursor on its card (D317).
  const card = page.getByTestId('risk-refound');
  await expect(card.getByRole('heading', { name: 'Re-found the vault' })).toBeFocused();
  await expect(
    card.getByText(
      'If someone else may hold the Master Key (an exposed Recovery Phrase or export password, a retirement you did not make, a device you did not pair), re-found the vault: what this device holds moves to a new vault under entirely new keys.',
      { exact: true },
    ),
  ).toBeVisible();
  await card.getByTestId('refound-start').click();

  // The warnings, and the confirmation they need (D46, D72), on a page over the Risk zone.
  const refound = page.getByTestId('refound');
  const warnings = refound.getByTestId('refound-warnings');
  // The warnings are the wizard's step 1, as in every destructive flow (D253).
  await expect(refound.getByTestId('wizard-step')).toHaveText('Step 1 of 5: Read the warnings');
  await expect(warnings).toContainText(
    'Sync this device first with every other device still in your hands: changes that are not on this device are lost. Afterwards, replace each other device’s vault by pairing it with this one, and destroy the backups of the old vault: they still open it with the old Recovery Phrase.',
  );
  await expect(warnings).toContainText(
    'The trash and the history of every item are emptied. Restore from the trash anything you still need first.',
  );
  await expect(warnings).toContainText(
    'Re-founding protects only what happens afterwards: whoever already copied the old vault keeps it.',
  );
  await expect(warnings).not.toContainText('This device was retired');
  await expect(refound.getByTestId('refound-understand').locator('..')).toHaveText(
    'I understand that changes not on this device, the trash and the history are lost, and that the other devices and the old backups stay with the old vault.',
  );
  await expect(refound.getByTestId('refound-corrupt')).toHaveCount(0);
  await expect(refound.getByTestId('refound-rejected')).toHaveCount(0);
  await expect(refound.getByTestId('refound-understand-rejected')).toHaveCount(0);
  await expect(button(page, 'Continue')).toBeDisabled();
  await refound.getByTestId('refound-understand').check();
  await button(page, 'Continue').click();

  // The proof of the user: a wrong password goes no further (D187).
  await expect(
    refound.getByText(
      'Confirm it is you with the local password of this vault, or with its unlock passkey.',
      { exact: true },
    ),
  ).toBeVisible();
  await refound.getByTestId('refound-password').fill(WRONG);
  await button(page, 'Confirm').click();
  await expect(refound.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('recovery-phrase')).toHaveCount(0);
  await refound.getByTestId('refound-password').fill(PASSWORD);
  await button(page, 'Confirm').click();

  // The new phrase, its confirmation, then the new local password.
  await expect(page.getByTestId('recovery-phrase')).toBeVisible({ timeout: 30_000 });
  const words: string[] = [];
  for (let n = 1; n <= 24; n++) {
    words.push((await page.getByTestId(`phrase-word-${String(n)}`).textContent()) ?? '');
  }
  expect(words).not.toEqual(oldWords);
  await button(page, 'I wrote them down').click();
  await answerConfirmation(page, words);
  await refound.getByTestId('new-password').fill(NEW_PASSWORD);
  await refound.getByTestId('confirm-password').fill(NEW_PASSWORD);
  // The storage warnings differ by browser (WebKit has two), so the wait is one notice more than now.
  const notices = Number(
    /\d+/.exec((await page.getByTestId('notices-open').textContent()) ?? '')?.[0],
  );
  await button(page, 'Re-found').click();

  // The new vault: the live item only, its own device only, a new phrase (D40, D72). Its notice is
  // on the Notices screen (D316), opened once the re-founding is done: leaving the page before drops
  // it.
  await expect(page.getByTestId('notices-open')).toContainText(`${String(notices + 1)} notices`, {
    timeout: 60_000,
  });
  await openNotices(page);
  await expect(page.getByTestId('refounded')).toContainText(
    'destroy the backups of the old vault',
    {
      timeout: 60_000,
    },
  );
  await page.getByTestId('refounded').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByTestId('refounded')).toHaveCount(0);
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(1);
  await openSettingsPage(page, 'devices');
  await expect(page.getByTestId('devices').getByTestId('device')).toHaveCount(1);
  await expect(page.getByTestId('devices').getByTestId('device-this')).toHaveCount(1);
  await openSettingsPage(page, 'recovery');
  await expect(page.getByTestId('recovery-current')).not.toHaveText(before);
  await backButton(page).click();
  await page.getByTestId('settings-backup').click();
  await expect(page.getByTestId('last-backup')).toHaveText(
    'No backup has been made on this device yet.',
  );
  await toList(page);
  await expect(button(page, 'ACME')).toBeVisible();
  // The new vault also has the backup reminder among its notices (D188, D316).
  await openNotices(page);
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  await toList(page);
  await expect(button(page, 'Discarded')).toHaveCount(0);
  await button(page, 'Trash').click();
  await expect(button(page, 'Discarded')).toHaveCount(0);

  // Only the new local password opens it.
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('unlock-password').fill(NEW_PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
  await expect(button(page, 'ACME')).toBeVisible();

  const secrets = [PASSWORD, WRONG, NEW_PASSWORD, SECRET, ...oldWords, ...words];
  expect(logged.filter((line) => secrets.some((s) => line.includes(s)))).toEqual([]);
  expect(logged).toEqual([]);
});
