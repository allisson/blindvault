// Automated accessibility checks (overview §13.7, D238): axe-core on every screen a single device
// reaches, in both themes, at the three layout widths. The screens a second device opens (the
// SAS comparison, a live sync) are left to the pairing and sync specs and the manual UX Gate run.

import { type Page, expect, test } from '@playwright/test';

import { THEMES, WIDTHS, audit } from './axe';
import {
  answerConfirmation,
  backButton,
  openDevices,
  openSettings,
  openSettingsPage,
  everydayLogins,
  openVault,
  readPhrase,
  startScreen,
  toList,
} from './create';
import { lock } from './lock';

// Creating a vault calibrates Argon2id at about 1 s (D9); each test also runs axe on every screen.
test.setTimeout(240_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const TOTP =
  'otpauth://totp/ACME:ana@acme.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  // The clipboard write succeeds the same way in every browser (see totp.spec.ts).
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.resolve() });
  });
});

for (const [layout, width] of WIDTHS) {
  for (const theme of THEMES) {
    test(`axe finds no violation on any screen, ${layout}, ${theme} theme (D238)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      // The theme follows the system by default (D232). Reduced motion measures each screen at
      // rest, not halfway through its entrance (D236).
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');

      // WebKit is Safari in a plain tab, where the first screen advises installing the app (D198).
      const advice = button(page, 'Continue in this tab');
      await expect(advice.or(button(page, 'Create a new vault'))).toBeVisible();
      if (await advice.isVisible()) await audit(page, 'the install advice');
      await startScreen(page);
      await audit(page, 'the start');
      await button(page, 'About').click();
      await expect(page.getByRole('heading', { name: 'About BlindVault' })).toBeVisible();
      await audit(page, 'About');
      await backButton(page).click();

      await button(page, 'Pair with an existing device').click();
      await audit(page, 'joining a vault');
      await button(page, 'Cancel').click();
      await button(page, 'Restore from a backup').click();
      await audit(page, 'restoring a backup');
      await button(page, 'Cancel').click();

      // Creation: the phrase, its confirmation, the local password, Vault ready.
      const words = await readPhrase(page);
      await audit(page, 'the Recovery Phrase');
      await button(page, 'I wrote them down').click();
      await audit(page, 'the phrase confirmation');
      await answerConfirmation(page, words);
      await expect(page.getByTestId('new-password')).toBeVisible();
      await audit(page, 'the local password');
      await page.getByTestId('new-password').fill(PASSWORD);
      await page.getByTestId('confirm-password').fill(PASSWORD);
      await button(page, 'Show password').first().click();
      await audit(page, 'the local password, filled and shown');
      await button(page, 'Create vault').click();
      await expect(page.getByTestId('ready')).toBeVisible({ timeout: 60_000 });
      await audit(page, 'Vault ready');
      await openVault(page);
      await audit(page, 'the empty vault');

      // Items: the type choice, the editor with the generator, a refused field, the view, history.
      await button(page, 'New item').click();
      await audit(page, 'the item type choice');
      await button(page, 'Login').click();
      await button(page, 'Generate').click();
      await audit(page, 'the item editor and the generator');
      await page.keyboard.press('Escape');
      await button(page, 'Save').click();
      await expect(page.getByText('Enter a title.')).toBeVisible();
      await audit(page, 'the item editor with an error');
      await page.getByTestId('item-title').fill('Harbor');
      await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Granite');
      await page.getByTestId('add-field').click();
      await page.getByTestId('add-field-totp').click();
      await page.getByTestId('custom-label').fill('2FA');
      await page.getByTestId('input-2FA').fill(TOTP);
      await button(page, 'Save').click();
      await expect(page.getByRole('heading', { name: 'Harbor', level: 1 })).toBeVisible();
      await expect(page.getByTestId('totp-ring')).toBeVisible();
      await audit(page, 'an item, with its TOTP ring and the save toast');
      // The "…" menu (D245), then a copy's toast (D250).
      await button(page, 'More actions').click();
      await expect(button(page, 'Move to trash')).toBeVisible();
      await audit(page, 'the actions menu');
      await page.keyboard.press('Escape');
      await button(page, 'Copy: Password').click();
      await expect(page.getByTestId('toast')).toContainText('Copied.');
      await audit(page, 'the copy toast');
      await button(page, 'Edit').click();
      await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Basalt');
      await button(page, 'Cancel').click();
      await audit(page, 'the discard confirmation');
      await button(page, 'Discard').click();
      await button(page, 'History').click();
      await audit(page, 'an item history');

      // The list (D246) and its type filter, a popover or a bottom sheet on a phone (D254), which
      // shows with a second type. On mobile, the list waits behind Back.
      await toList(page);
      await button(page, 'New item').click();
      await button(page, 'Secure note').click();
      await page.getByTestId('item-title').fill('Memo');
      await button(page, 'Save').click();
      await expect(page.getByRole('heading', { name: 'Memo', level: 1 })).toBeVisible();
      await toList(page);
      await audit(page, 'the item list');
      // A desktop's chips are in the list already (D316).
      if (layout !== 'desktop') {
        await page.getByTestId('type-pill').click();
        await expect(page.getByRole('group', { name: 'Filter by type' })).toBeVisible();
        await audit(page, 'the type filter');
        await page.keyboard.press('Escape');
      }
      if (layout === 'mobile') {
        await page.getByTestId('folder-pill').click();
        await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible();
        await audit(page, 'the folder sheet');
        await page.keyboard.press('Escape');
      }

      // The everyday screens of Phase 13 (D361): a favorite with a repeated password, the list with
      // it and its order, Password health with both lists, Recovery.
      await everydayLogins(page);
      await expect(page.getByTestId('repeated-badge')).toBeVisible();
      await audit(page, 'a favorite with a repeated password');
      await toList(page);
      await audit(page, 'the list with a favorite');
      await page.getByTestId('sort-pill').click();
      await expect(page.getByRole('radio', { name: 'Last change', exact: true })).toBeVisible();
      await audit(page, 'the order of the list');
      await page.keyboard.press('Escape');
      await openSettingsPage(page, 'health');
      await expect(page.getByTestId('health-weak')).toContainText('Forum', { timeout: 30_000 });
      await expect(page.getByTestId('health')).toHaveAttribute('data-running', 'false');
      await audit(page, 'Password health');
      await openSettingsPage(page, 'copies');
      await expect(page.getByTestId('copies-headline')).toBeVisible();
      await audit(page, 'Recovery');

      // Settings, with About in it (D192).
      await openSettings(page);
      await audit(page, 'Settings');
      // Devices, a main destination of its own (D316), and the densest page of Settings (D252).
      await openDevices(page);
      await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
      await audit(page, 'Devices');
      await openSettingsPage(page, 'backup');
      await expect(page.getByRole('heading', { name: 'Backup', level: 1 })).toBeVisible();
      await audit(page, 'Settings, Backup');
      await backButton(page).click();

      // Locked: unlock, and the forgotten password.
      await lock(page);
      await expect(page.getByTestId('unlock-password')).toBeVisible();
      await audit(page, 'the unlock');
      await page.getByTestId('unlock-password').fill('wrong-password-1234');
      await button(page, 'Unlock').click();
      await expect(page.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
      await audit(page, 'the unlock with an error');
      await button(page, 'Forgot the password?').click();
      await audit(page, 'the forgotten password');
    });
  }
}
