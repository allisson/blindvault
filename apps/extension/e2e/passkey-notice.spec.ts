// The notice of stored passkeys off for sites (extension.md §7.1, D338), on Chromium, with the
// released package: no host permission, so Settings → Passkeys is off. The vault gets a passkey from
// the real Bitwarden export, since with the switch off no site can save one.

import { fileURLToPath } from 'node:url';

import { createVault, openNotices, openSettingsPage, toList } from '../../web/e2e/create.ts';
import { lock } from '../../web/e2e/lock.ts';
import { expect, test } from './fixtures';

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const BITWARDEN = fileURLToPath(
  new URL(
    '../../../tests/fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.json',
    import.meta.url,
  ),
);

test('a vault holding passkeys says sites are not offered them while the switch is off', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  await createVault(page, PASSWORD);

  // No passkey yet: no notice.
  await openNotices(page);
  await expect(page.getByTestId('backup-reminder')).toBeVisible();
  await expect(page.getByTestId('site-passkeys-off')).toHaveCount(0);

  await openSettingsPage(page, 'import');
  await page.getByRole('radio', { name: 'Bitwarden' }).check();
  await page.getByTestId('import-file').setInputFiles(BITWARDEN);
  await page.getByTestId('file-continue').click();
  await expect(page.getByTestId('import-preview')).toContainText('Passkeys imported: 1.');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into .+: 4\./,
  );

  // The passkey's card says it in one line.
  await toList(page);
  await page.getByRole('button', { name: /^Imported from Bitwarden / }).click();
  await page
    .getByRole('button', { name: /webauthn\.io/ })
    .first()
    .click();
  await expect(page.getByTestId('passkey')).toContainText('webauthn.io');
  await expect(page.getByTestId('passkey-not-offered')).toHaveText(
    'Not offered to sites while Settings → Passkeys is off.',
  );

  // The notice, until Not now; a lock brings it back.
  await openNotices(page);
  const notice = page.getByTestId('site-passkeys-off');
  await expect(notice).toContainText('Your vault holds passkeys, but sites are not offered them');
  await notice.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await lock(page);
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await page.getByTestId('unlock-password').press('Enter');
  await expect(page.getByTestId('unlock-password')).toBeHidden();
  await openNotices(page);

  // Its button opens the switch, still off: the permission is asked only on the switch's click.
  await notice.getByRole('button', { name: 'Open Settings → Passkeys', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Use BlindVault for passkeys' });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
});
