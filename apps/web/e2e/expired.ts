// A pairing's error screen (D316) reached with one device: the device that holds the vault shows
// its pairing text, and nothing answers it before the session's 10 minutes run out (§11).

import { SESSION_TIMEOUT_MS } from '@blindvault/sync';
import { type Page, expect } from '@playwright/test';

import { checkSameNetwork, openDevices, openSettingsPage, toList } from './create';
import { fillPassword } from './password';

/**
 * From an unlocked vault, starts a pairing and lets it expire; leaves its error screen open. The
 * page's clock must be installed before it loaded, and the page served from `PAIRING_URL`, where
 * Firefox gathers its ICE candidates.
 */
export async function expirePairing(page: Page, password: string): Promise<void> {
  // An hour of inactivity: only the pairing's 10 minutes end anything (D93).
  await openSettingsPage(page, 'locking');
  await page.getByTestId('autoLockMinutes').fill('60');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await toList(page);
  await openDevices(page);
  await page.getByRole('button', { name: 'Pair a device…', exact: true }).click();
  await checkSameNetwork(page);
  await fillPassword(page.getByTestId('invite-password'), password);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByTestId('pairing-text')).not.toHaveValue('', { timeout: 30_000 });
  await page.clock.runFor(SESSION_TIMEOUT_MS + 1_000);
  await expect(page.getByTestId('pairing-failed')).toHaveAttribute('data-reason', 'expired');
}
