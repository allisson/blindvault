import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { type Page, expect, test } from '@playwright/test';

import { backButton, createVault, openSettingsPage, startScreen } from './create';

// Calibrating Argon2id targets about 1 s per derivation (D9).
test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

// The version the build writes to version.txt (D191).
const VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

async function expectAbout(page: Page, hash: string): Promise<void> {
  const about = page.getByTestId('about');
  await expect(about.getByTestId('about-version')).toHaveText(VERSION);
  await expect(about.getByTestId('about-hash')).toHaveText(hash);
  await expect(
    about.getByText(
      'The app shows these values about itself, and a modified app can show any value. They do not prove which code runs.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(about).toContainText('shasum -a 256 -c asset-manifest.txt');
  // The claim of D337, always with what it does not cover.
  const postQuantum = about.getByTestId('about-post-quantum');
  await expect(postQuantum).toContainText(
    'Hybrid post-quantum cryptography (X25519 + ML-KEM-768) in every key exchange between devices and in the part of a backup the Recovery Phrase opens.',
  );
  for (const limit of [
    'the browser’s DTLS layer',
    'passkeys stored for sites',
    'the signatures of the stores and of the APK',
    'a Recovery Phrase created before this protection',
  ])
    await expect(postQuantum).toContainText(limit);
  await expect(postQuantum).not.toContainText(/quantum-proof|quantum-safe/i);
  const releases = about.getByRole('link', { name: 'Releases on GitHub' });
  await expect(releases).toHaveAttribute('href', 'https://github.com/allisson/blindvault/releases');
  await expect(releases).toHaveAttribute('rel', 'noopener noreferrer');
}

test('shows the version and the hash of the running build, before unlock and in Settings (D192)', async ({
  page,
  request,
}) => {
  const manifest = await (await request.get('/asset-manifest.txt')).body();
  const hash = createHash('sha256').update(manifest).digest('hex');

  await page.goto('/');
  await startScreen(page);
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'About BlindVault' })).toBeVisible();
  await expectAbout(page, hash);
  await backButton(page).click();
  await startScreen(page);

  await createVault(page, PASSWORD);
  await openSettingsPage(page, 'about');
  await expectAbout(page, hash);

  // Opening About before unlock hides the screen without losing what was typed.
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByTestId('unlock-password')).toBeHidden();
  await backButton(page).click();
  await expect(page.getByTestId('unlock-password')).toHaveValue(PASSWORD);
});
