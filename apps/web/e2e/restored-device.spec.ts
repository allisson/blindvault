import { readFile } from 'node:fs/promises';

import { type Page, expect, test } from '@playwright/test';

import {
  askRetire,
  confirmRetire,
  createVault,
  openSettingsPage,
  startScreen,
  switchSettingsPage,
} from './create';

// Creation, export and restore each calibrate or derive Argon2id at about 1 s (D9).
test.setTimeout(240_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const NEW_PASSWORD = 'meadow-copper-signal-anchor-3071';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function watchLogs(page: Page): string[] {
  const logged: string[] = [];
  page.on('console', (message) => logged.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logged.push(`pageerror: ${String(error.stack ?? error)}`));
  return logged;
}

/** Locks and deletes every database of this origin: the browser lost its storage. */
async function loseStorage(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => {
          resolve();
        };
        request.onerror = () => {
          reject(new Error('delete failed'));
        };
      });
    }
  });
  await page.goto('/');
  await startScreen(page);
}

test('a restored device is unregistered, is told to get re-admitted, and retires the lost device (D30, D41, D119, D186)', async ({
  page,
}) => {
  const logged = watchLogs(page);
  await page.goto('/');
  const words = await createVault(page, PASSWORD);
  await openSettingsPage(page, 'devices');

  // The creator: its own record only, so it is the only device (D119), with nothing to retire.
  const devices = page.getByTestId('devices');
  await expect(devices.getByTestId('device')).toHaveCount(1);
  await expect(devices.getByTestId('device-this')).toHaveCount(1);
  await expect(devices.getByTestId('devices-only')).toBeVisible();
  await expect(devices.getByTestId('device-retire')).toHaveCount(0);
  const name = (
    (await devices.getByTestId('device').getByTestId('device-label').textContent()) ?? ''
  ).trim();
  expect(name).not.toBe('');

  await switchSettingsPage(page, 'backup');
  await page.getByTestId('backup-password').fill(PASSWORD);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    button(page, 'Export').click(),
  ]);
  const backup = await readFile(await download.path());
  await loseStorage(page);

  await button(page, 'Restore from a backup').click();
  await page.getByTestId('restore-file').setInputFiles({
    name: 'blindvault-backup.bvault',
    mimeType: 'application/octet-stream',
    buffer: backup,
  });
  await page.getByTestId('file-continue').click();
  await page.getByTestId('restore-phrase').fill(words.join(' '));
  await button(page, 'Open the backup').click();
  await page.getByTestId('new-password').fill(NEW_PASSWORD);
  await page.getByTestId('confirm-password').fill(NEW_PASSWORD);
  await button(page, 'Restore').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 60_000 });

  // Once, right after the restore, on "Vault ready": re-admission is recommended (D30, D186, D198).
  await expect(page.getByTestId('ready-readmit')).toContainText('only through backups');
  await expect(page.getByTestId('ready-pair')).toHaveCount(0);
  await button(page, 'See the devices').click();
  await expect(page.getByTestId('ready')).toHaveCount(0);
  // The re-admission opens at the choice of who shows first (D234).
  await expect(page.getByTestId('readmission-first').getByRole('radio')).toBeFocused();
  await button(page, 'Cancel').click();

  // Settings keeps it while unregistered: the old device is listed, this one is not.
  await expect(devices.getByTestId('devices-readmit')).toBeVisible();
  await expect(devices.getByTestId('device')).toHaveCount(1);
  await expect(devices.getByTestId('device')).toContainText(name);
  await expect(devices.getByTestId('device-this')).toHaveCount(0);
  // Erasing it now leaves no Device record of its own to retire (D205).
  await switchSettingsPage(page, 'erase');
  await button(page, 'Erase this vault from this device…').click();
  const erase = page.getByTestId('erase-warning');
  await expect(
    erase.getByText('This device has no Device record left to retire.', { exact: true }),
  ).toBeVisible();
  await erase.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(erase).toHaveCount(0);
  await switchSettingsPage(page, 'devices');

  // Retiring asks for a confirmation that says what it is not; cancel writes nothing.
  expect(await askRetire(page)).toBe(name);
  const confirm = devices.getByTestId('retire-confirm');
  await expect(confirm.getByRole('heading', { name: `Retire ${name}?` })).toBeVisible();
  await expect(
    confirm.getByText('It stops syncing with this vault, and that cannot be undone.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(confirm.getByRole('note')).toHaveText(
    'Retiring is not revoking. Whatever that device already holds stays readable to whoever has it. If it may be in someone else’s hands, re-found the vault.It learns it is retired only when it syncs with one of your devices.',
  );
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(devices.getByTestId('device')).toHaveCount(1);

  await askRetire(page);
  await confirmRetire(page).click();
  await expect(devices.getByRole('status')).toHaveText(`${name} is retired.`);
  await expect(devices.getByTestId('device')).toHaveCount(0);
  await expect(devices.getByTestId('devices-retired-count')).toHaveText(
    '1 retired device is not shown here',
  );
  // No other non-retired device: now the only one (D119).
  await expect(devices.getByTestId('devices-only')).toBeVisible();
  await expect(devices.getByTestId('devices-readmit')).toHaveCount(0);

  // As stored: still retired after a new unlock.
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await page.getByTestId('unlock-password').fill(NEW_PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
  await expect(page.getByTestId('ready')).toHaveCount(0);
  await expect(page.getByTestId('readmission')).toHaveCount(0);
  await openSettingsPage(page, 'devices');
  await expect(devices.getByTestId('devices-retired-count')).toBeVisible();

  const secrets = [PASSWORD, NEW_PASSWORD, ...words];
  expect(logged.filter((line) => secrets.some((s) => line.includes(s)))).toEqual([]);
  expect(logged).toEqual([]);
});
