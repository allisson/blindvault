import { type Page, expect, test } from '@playwright/test';

import { audit } from './axe';
import { backButton, createVault, openNotices, openSettingsPage, toList } from './create';
import { lock } from './lock';

// Recovery (overview §13.1, D361): the copies left if this device is lost, and what the app cannot
// know. The headline for an earlier phrase is in phrase-regeneration.spec.ts, and the one for
// another device in sync.spec.ts.

// Calibrating Argon2id targets about 1 s per derivation (D9); the export derives again.
test.setTimeout(180_000);

// Not Safari's: its plain-tab notice would take the place of a phone's last backup line (D196, D357).
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

test.use({ contextOptions: { reducedMotion: 'reduce' }, userAgent: CHROME });

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const DAY = 24 * 60 * 60 * 1000;
// 2026-03-04 at noon, local time.
const T0 = new Date(2026, 2, 4, 12).getTime();

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function newItem(page: Page, title: string) {
  await toList(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}

/** Moves the clock under a locked vault: a jump while unlocked is the inactivity lock's (§7). */
async function later(page: Page, time: number) {
  await lock(page);
  await page.clock.setSystemTime(time);
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
}

test('says what is left if this device is lost, from the last backup line and Settings (D361)', async ({
  page,
}) => {
  await page.clock.install({ time: T0 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  await newItem(page, 'ACME');

  // The status card's last backup opens it, over the Settings index.
  await page.getByTestId('status-backup').click();
  await expect(page.getByRole('heading', { name: 'Recovery', level: 1 })).toBeFocused();
  const headline = page.getByTestId('copies-headline');
  const backup = page.getByTestId('copies-backup');
  await expect(headline).toContainText('Only this device has the recent data');
  await expect(headline).toContainText(
    'No backup was made on this device, and no other device is paired.',
  );
  await expect(backup).toContainText('No backup made on this device.');
  await expect(page.getByTestId('copies-phrase')).toContainText(
    'Created on Mar 4, 2026. Without a backup, it recovers nothing by itself.',
  );
  // What the app cannot know is always there.
  for (const line of [
    'Where the backup file is, and whether it still exists.',
    'Whether you still have the 24 words.',
    'Whether the other devices are still with you.',
  ]) {
    await expect(page.getByText(line, { exact: true })).toBeVisible();
  }
  await audit(page, 'Recovery, only this device');

  // Pair and Check the phrase lead to their screens.
  await button(page, 'Check the phrase').click();
  await expect(page.getByTestId('check-phrase')).toBeFocused();
  await backButton(page).click();
  await button(page, 'Pair a device').click();
  await expect(page.getByTestId('devices')).toBeVisible();

  // Make a backup, then Back: the backup is a recent copy, and nothing changed since.
  await openSettingsPage(page, 'copies');
  await backup.getByRole('button', { name: 'Make a backup' }).click();
  await expect(page.getByTestId('backup-password')).toBeFocused();
  await page.getByTestId('backup-password').fill(PASSWORD);
  await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    button(page, 'Export').click(),
  ]);
  await button(page, 'Back to Recovery').click();
  await expect(headline).toContainText('There is another recent copy');
  await expect(headline).toContainText('The last backup is from Mar 4.');
  await expect(backup).toContainText(
    'Made on this device on Mar 4, 2026. It opens with the current phrase.',
  );
  await expect(backup).not.toContainText('changed since then');
  await audit(page, 'Recovery, a recent backup');
  await backButton(page).click();
  await expect(page.getByTestId('settings-copies')).toContainText('There is another recent copy');
  // In Portuguese the short date brings its own period: one ends the sentence, not two.
  await page.getByTestId('settings-language').click();
  await page.getByRole('combobox').selectOption('pt-BR');
  await button(page, 'Voltar para Configurações').click();
  await page.getByTestId('settings-copies').click();
  await expect(headline).toContainText(/O último backup é de 4 mar\.$/);
  await button(page, 'Voltar para Configurações').click();
  await page.getByTestId('settings-language').click();
  await page.getByRole('combobox').selectOption('en');

  // A later item counts as changed; 30 days on, the backup is no recent copy.
  await later(page, T0 + DAY);
  await newItem(page, 'Harbor');
  await page.getByTestId('status-backup').click();
  await expect(backup).toContainText('1 item changed since then.');
  await later(page, T0 + 31 * DAY);
  await openSettingsPage(page, 'copies');
  await expect(headline).toContainText('Only this device has the recent data');
  await expect(headline).toContainText(
    'In the last 30 days, no backup was made on this device and no device synced with it.',
  );
});

test("a phone's last backup line opens Recovery, which fits every width in both languages (D361)", async ({
  page,
}) => {
  // The browser keeps the storage, so no notice takes the line's place (D357).
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persisted', { value: () => Promise.resolve(true) });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  await openNotices(page);
  await page
    .getByTestId('backup-reminder')
    .getByRole('button', { name: 'Dismiss', exact: true })
    .click();
  await toList(page);
  const line = page.getByTestId('status-line');
  await expect(line).toHaveText('No backup yet');
  const box = await line.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await line.click();
  const screen = page.getByTestId('copies');
  await expect(screen).toBeVisible();

  const fits = async (label: string) => {
    for (const width of [360, 800, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(screen).toBeVisible();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${label} at ${String(width)}`).toBeLessThanOrEqual(0);
      await audit(page, `Recovery, ${label}, ${String(width)}`);
    }
  };
  await fits('en');
  await backButton(page).click();
  await page.getByTestId('settings-language').click();
  await page.getByRole('combobox').selectOption('pt-BR');
  await page.getByRole('button', { name: 'Voltar para Configurações' }).click();
  await page.getByTestId('settings-copies').click();
  await expect(page.getByTestId('copies-headline')).toContainText(
    'Só este aparelho tem os dados recentes',
  );
  await fits('pt-BR');
});
