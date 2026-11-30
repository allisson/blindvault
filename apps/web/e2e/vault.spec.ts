import { type CborMap, type CborValue, decodeCbor } from '@blindvault/crypto';
import { type Page, expect, test } from '@playwright/test';

import { formAlert } from './alerts';
import { backButton, confirmPhrase, createVault, openSettingsPage } from './create';

// Calibrating Argon2id targets about 1 s per derivation (D9), on every browser.
test.setTimeout(90_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const NEXT = 'meadow-copper-signal-ferry-5830';

async function create(page: Page, password = PASSWORD) {
  await page.goto('/');
  await createVault(page, password);
}

async function unlock(page: Page, password: string) {
  await page.getByTestId('unlock-password').fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

test('refuses a weak or mismatched password before creating (D71)', async ({ page }) => {
  await page.goto('/');
  await confirmPhrase(page);
  const submit = page.getByRole('button', { name: 'Create vault' });
  await page.getByTestId('new-password').fill('password123');
  await page.getByTestId('confirm-password').fill('password123');
  await expect(submit).toBeDisabled();
  // Random but short: no pattern for zxcvbn to name, so the app's own warning.
  await page.getByTestId('new-password').fill('Xq7#vL2p');
  await expect(
    page.getByText('This password is too easy to guess. Use a longer passphrase.', { exact: true }),
  ).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(`${PASSWORD}x`);
  await expect(page.getByText('The passwords do not match.')).toBeVisible();
  await expect(submit).toBeDisabled();
  // A badge beside the app's name opens the whole text (D254).
  await expect(page.getByTestId('preview-banner')).toBeHidden();
  await page.getByTestId('preview-badge').click();
  await expect(page.getByTestId('preview-badge')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('preview-banner')).toHaveText(
    'Preview build: vaults and backups made here may not open in a later version, and no migration is planned for them. Do not keep anything here you cannot lose.',
  );
});

test('creates, locks, refuses a wrong password and unlocks, keeping the URL and history', async ({
  page,
}) => {
  await create(page);
  await expect(page.getByTestId('preview-badge')).toHaveText('Preview');
  const before = await page.evaluate(() => window.history.length);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await backButton(page).click();
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await expect(page.getByTestId('lock-state')).toHaveText('Locked');
  await unlock(page, 'not the password at all');
  await expect(page.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
  await unlock(page, PASSWORD);
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
  // D167: no vault identifier or screen in the URL or the history. The one entry the app
  // pushed for the system's back carries no state (D197).
  expect(new URL(page.url()).pathname).toBe('/');
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => window.history.length)).toBe(before + 1);
  expect(await page.evaluate(() => window.history.state as unknown)).toBeNull();
});

/** The stored Local Config bytes, read straight from IndexedDB. */
function storedLocalConfig(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const [info] = (await indexedDB.databases()).filter((d) => d.name?.startsWith('blindvault-'));
    const name = info?.name;
    if (!name) throw new Error('no vault database');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new Error('open failed'));
      };
    });
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const request = db.transaction('localConfig').objectStore('localConfig').get('localConfig');
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          reject(new Error('read failed'));
        };
      });
      return Array.from(value as Uint8Array);
    } finally {
      db.close();
    }
  });
}

test('refuses a near miss and an unrelated password alike, changing nothing stored (Gate A)', async ({
  page,
}) => {
  await create(page);
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await expect(page.getByTestId('lock-state')).toHaveText('Locked');
  const before = await storedLocalConfig(page);
  for (const attempt of [`${PASSWORD.slice(0, -1)}5`, 'meadow-copper-signal-ferry-5830']) {
    await unlock(page, attempt);
    const alert = formAlert(page);
    await expect(alert).toHaveText('Wrong password. Check caps lock and the keyboard layout.', {
      timeout: 30_000,
    });
    // The typed password does not stay in the field.
    await expect(page.getByTestId('unlock-password')).toHaveValue('');
    await expect(page.getByTestId('lock-state')).toHaveText('Locked');
  }
  expect(await storedLocalConfig(page)).toEqual(before);
  await unlock(page, PASSWORD);
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
});

test('stores in cleartext only the allowed Local Config fields (CRYPTO-INV-019)', async ({
  page,
}) => {
  await create(page);
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await expect(page.getByTestId('lock-state')).toHaveText('Locked');
  const config = decodeCbor(Uint8Array.from(await storedLocalConfig(page))) as CborMap;
  const keys = (value: CborValue | undefined) => [...(value as CborMap).keys()].sort();
  expect(keys(config)).toEqual([
    'encrypted',
    'kek',
    'localConfigFormatVersion',
    'localConfigId',
    'vaultId',
  ]);
  expect(keys(config.get('kek'))).toEqual(['memlimit', 'mkWrap', 'opslimit', 'salt']);
  expect(keys(config.get('encrypted'))).toEqual(['c', 'n']);
});

test('keeps the vault after a reload, locked', async ({ page }) => {
  await create(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Unlock the vault' })).toBeVisible();
  await unlock(page, PASSWORD);
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
});

test('changes the password only with the current one (D168)', async ({ page }) => {
  await create(page);
  await openSettingsPage(page, 'password');
  const change = page.getByRole('button', { name: 'Change password' });
  await page.getByTestId('current-password').fill('not the password at all');
  await page.getByTestId('new-password').fill(NEXT);
  await page.getByTestId('confirm-password').fill(NEXT);
  await change.click();
  await expect(page.getByText('The current password is wrong.')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('current-password').fill(PASSWORD);
  await change.click();
  await expect(page.getByText('Password changed.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await unlock(page, PASSWORD);
  await expect(page.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
  await unlock(page, NEXT);
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
});

test('refuses a lock preference outside its range (D151)', async ({ page }) => {
  await create(page);
  await openSettingsPage(page, 'locking');
  await page.getByTestId('autoLockMinutes').fill('0');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('A value is outside its range.')).toBeVisible();
  await page.getByTestId('autoLockMinutes').fill('10');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
});

test('switches layout with the viewport width without locking (D15)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await create(page);
  const shell = page.locator('[data-layout]');
  await expect(shell).toHaveAttribute('data-layout', 'mobile');
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(shell).toHaveAttribute('data-layout', 'tablet');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(shell).toHaveAttribute('data-layout', 'desktop');
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked');
});

test('a second app window does not open the vault, and takes it over (D51)', async ({
  page,
  context,
}) => {
  await create(page);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText('BlindVault is open in another window.')).toBeVisible();
  await expect(
    second.getByText('This locks the vault in the other window.', { exact: true }),
  ).toBeVisible();
  await second.getByRole('button', { name: 'Use here' }).click();
  await expect(second.getByRole('heading', { name: 'Unlock the vault' })).toBeVisible();
  await expect(page.getByText('BlindVault is open in another window.')).toBeVisible();
  await expect(page.getByTestId('lock-state')).toHaveText('Locked');
});

test.describe('in Portuguese', () => {
  test.use({ locale: 'pt-BR' });

  test('shows the UI in pt-BR (D165)', async ({ page }) => {
    await page.goto('/');
    // Playwright's WebKit is Safari in a plain tab: the install advice comes first (D198).
    const create = page.getByRole('button', { name: 'Criar um cofre novo' });
    const advice = page.getByRole('button', { name: 'Continuar nesta aba' });
    await expect(create.or(advice)).toBeVisible();
    if (await advice.isVisible()) await advice.click();
    await expect(create).toBeVisible();
    // No vault yet, so no lock state; the preview badge is translated (D254).
    await expect(page.getByTestId('preview-badge')).toHaveText('Prévia');
  });
});
