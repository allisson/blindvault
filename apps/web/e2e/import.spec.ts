import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { type Page, expect, test } from '@playwright/test';

import { createVault, openSettingsPage, toList } from './create';
import { storedPlaintext } from './stored';

// Import (overview §15, D123, D125, D146): preview, one commit into a landing folder, the delete
// reminder; an encrypted export refused; a lock before the commit writes nothing; no plaintext of
// the file stored.

// Creation and the unlock each run Argon2id at about 1 s (D9).
test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const FOLDER = /^Imported from Bitwarden /;
const USERNAME = 'lucas.prado.4417';
const SECRET = 'Ember-Quill-8830-Fjord';
const NOTE = 'Gate code 5512 behind the shed';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function exportFile(encrypted: boolean) {
  const json = JSON.stringify({
    encrypted,
    folders: [{ id: 'f', name: 'Work' }],
    items: [
      {
        id: '1',
        type: 1,
        name: 'Google',
        folderId: 'f',
        login: { username: USERNAME, password: SECRET },
      },
      { id: '2', type: 2, name: 'Wifi', notes: NOTE, secureNote: { type: 0 } },
    ],
  });
  return { name: 'bitwarden_export.json', mimeType: 'application/json', buffer: Buffer.from(json) };
}

async function preview(page: Page) {
  await openSettingsPage(page, 'import');
  await page.getByRole('radio', { name: 'Bitwarden' }).check();
  await expect(page.getByText('holds every secret in plaintext')).toBeVisible();
  await page.getByTestId('import-file').setInputFiles(exportFile(true));
  await page.getByTestId('file-continue').click();
  await expect(
    page.getByText('This Bitwarden export is encrypted. Export it again unencrypted'),
  ).toBeVisible();
  await page.getByTestId('import-file').setInputFiles(exportFile(false));
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText(
    /Items to import into a new folder, Imported from Bitwarden .+: 2\./,
  );
  await expect(shown).toContainText(
    'Entries skipped, unreadable or above the size limit of an item: 0.',
  );
  await expect(shown).toContainText('Attachments dropped: 0.');
  // No file password: the wizard counts three steps (D253).
  await expect(page.getByTestId('wizard-step')).toHaveText('Step 2 of 3: Check what comes in');
}

test('imports a Bitwarden export into a landing folder in one commit, after a preview (D125)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  // A lock before the commit writes nothing (§7).
  await preview(page);
  await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: FOLDER })).toHaveCount(0);

  await preview(page);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from Bitwarden .+: 2\./,
  );
  await expect(page.getByTestId('import-result')).toContainText('Delete bitwarden_export.json now');

  await toList(page);
  await page.getByRole('button', { name: FOLDER }).click();
  await expect(button(page, 'Wifi')).toBeVisible();
  await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: 'Work' }).click();
  await expect(button(page, 'Google')).toBeVisible();

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001).
  const stored = await storedPlaintext(page, [
    'Google',
    'Wifi',
    USERNAME,
    SECRET,
    NOTE,
    'Imported from',
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});

test('imports the real Bitwarden export with its passkey, and stores none of its text (D321, D322)', async ({
  page,
}) => {
  const file = fileURLToPath(
    new URL(
      '../../../tests/fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.json',
      import.meta.url,
    ),
  );
  const credential = (
    JSON.parse(readFileSync(file, 'utf8')) as {
      items: { login?: { fido2Credentials?: Record<string, string>[] } }[];
    }
  ).items.flatMap((i) => i.login?.fido2Credentials ?? [])[0];
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  await openSettingsPage(page, 'import');
  await page.getByRole('radio', { name: 'Bitwarden' }).check();
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText(
    /Items to import into a new folder, Imported from Bitwarden .+: 4\./,
  );
  await expect(shown).toContainText('Passkeys imported: 1.');
  await expect(page.getByTestId('import-passkeys-counter')).toHaveCount(0);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from Bitwarden .+: 4\./,
  );

  await toList(page);
  await page.getByRole('button', { name: FOLDER }).click();
  await button(page, 'webauthn.io').click();
  const passkey = page.getByTestId('passkey');
  await expect(passkey).toContainText('webauthn.io');
  await expect(passkey).toContainText('bv-fixture-bw-bsgbo4');

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001, D321).
  const stored = await storedPlaintext(page, [
    'bv-fixture-bw-bsgbo4',
    'fixture-pass-123',
    'first twin',
    credential?.keyValue ?? 'keyValue',
    credential?.userHandle ?? 'userHandle',
    credential?.credentialId ?? 'credentialId',
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});

test('imports the real Proton Pass export with its two passkeys, and stores none of its text (D321, D324)', async ({
  page,
}) => {
  const file = fileURLToPath(
    new URL(
      '../../../tests/fixtures/imports/protonpass/proton-pass-web-1.44.0.zip',
      import.meta.url,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  await openSettingsPage(page, 'import');
  await page
    .locator('label')
    .filter({ hasText: /^Proton Pass$/ })
    .click();
  await expect(page.getByRole('radio', { name: 'Proton Pass' })).toBeChecked();
  await expect(page.getByText(/export carries no passkey/)).toHaveCount(0);
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText(
    /Items to import into a new folder, Imported from Proton Pass .+: 2\./,
  );
  await expect(shown).toContainText('Passkeys imported: 2.');
  await expect(page.getByTestId('import-passkeys-format')).toHaveCount(0);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from Proton Pass .+: 2\./,
  );

  await toList(page);
  await page.getByRole('button', { name: /^Imported from Proton Pass / }).click();
  await page
    .getByRole('button', { name: /^Personal/ })
    .first()
    .click();
  await button(page, 'webauthn.io').first().click();
  await expect(page.getByTestId('passkey')).toContainText('webauthn.io');

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001, D321).
  const b64 = (s: string) => Buffer.from(s).toString('base64');
  const stored = await storedPlaintext(page, [
    'bv-fixture-pp-k7q2m9',
    'bv-fixture-pp-es256',
    'Autosaved on https://webauthn.io/',
    'PPyZq5EG9F7Y+Ew92tgsDg==',
    'EKIBG+oUoGyfu+O3hEUaxA==',
    b64('webauthnio-bv-fixture-pp-k7q2m9'),
    b64('webauthnio-bv-fixture-pp-es256'),
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});

test('imports a Proton Pass attachment as its export code writes one, and stores none of its text (D321, D327)', async ({
  page,
}) => {
  const file = fileURLToPath(
    new URL(
      '../../../tests/fixtures/imports/protonpass/proton-pass-web-1.44.0-derived-attachment.zip',
      import.meta.url,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  await openSettingsPage(page, 'import');
  await page
    .locator('label')
    .filter({ hasText: /^Proton Pass$/ })
    .click();
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText('Attachments imported: 1.');
  await expect(shown).toContainText('Attachments dropped: 1.');
  await expect(page.getByTestId('import-attachments-unlinked')).toHaveCount(0);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from Proton Pass .+: 2\./,
  );

  await toList(page);
  await page.getByRole('button', { name: /^Imported from Proton Pass / }).click();
  await page
    .getByRole('button', { name: /^Personal/ })
    .first()
    .click();
  // Both items are titled webauthn.io; the first of the export, k7q2m9's, lists the files.
  await button(page, 'webauthn.io').filter({ hasText: 'bv-fixture-pp-k7q2m9' }).click();
  await expect(page.getByTestId('attachment-file')).toHaveCount(1);
  await expect(page.getByText('bv-fixture-pp-gone.1c40ad017a1e32ce.pdf')).toBeVisible();
  const saved = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download: bv-fixture-pp-attach.1c40ad017a1e32ce.txt' })
    .click();
  const download = await saved;
  expect(download.suggestedFilename()).toBe('bv-fixture-pp-attach.1c40ad017a1e32ce.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(
    "BlindVault Proton Pass derived fixture: an attachment added as Proton's export code writes one (D327).\n",
  );

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001, D321).
  const stored = await storedPlaintext(page, [
    'Proton Pass derived fixture',
    'bv-fixture-pp-attach',
    'bv-fixture-pp-gone',
    'bv-fixture-pp-k7q2m9',
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});

test('imports the real Bitwarden zip with its attachments, and stores none of their text (D321, D322)', async ({
  page,
}) => {
  const file = fileURLToPath(
    new URL(
      '../../../tests/fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.zip',
      import.meta.url,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  await openSettingsPage(page, 'import');
  await page.getByRole('radio', { name: 'Bitwarden' }).check();
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText(
    /Items to import into a new folder, Imported from Bitwarden .+: 4\./,
  );
  await expect(shown).toContainText('Attachments imported: 3.');
  await expect(shown).toContainText('Passkeys imported: 1.');
  await expect(page.getByTestId('import-attachments-unlinked')).toContainText(
    'Attachments not imported, since the file does not show which item holds them: 2. attachments/Twin/twin.txt, attachments/Twin_1/twin.txt',
  );
  await expect(page.getByTestId('import-attachments-size')).toHaveCount(0);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from Bitwarden .+: 4\./,
  );

  await toList(page);
  await page.getByRole('button', { name: FOLDER }).click();
  await button(page, 'Bank: A/B').click();
  await expect(page.getByTestId('attachment-file')).toHaveCount(2);
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download: statement.txt' }).click();
  const download = await saved;
  expect(download.suggestedFilename()).toBe('statement.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(
    'Statement for account A/B, fixture data.\n',
  );

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001, D321).
  const stored = await storedPlaintext(page, [
    'Statement for account A/B',
    'First twin.',
    'Second twin.',
    'Fixture attachment on the passkey item',
    'bv-fixture-bw-bsgbo4',
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});

test('imports the real 1Password export with its Document and attachments, and stores none of their text (D321, D325)', async ({
  page,
}) => {
  const file = fileURLToPath(
    new URL(
      '../../../tests/fixtures/imports/onepassword/1password-mac-8.12.48.1pux',
      import.meta.url,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);

  await openSettingsPage(page, 'import');
  await page
    .locator('label')
    .filter({ hasText: /^Dashlane$/ })
    .click();
  await expect(page.getByText(/^A Dashlane export carries no passkey\./)).toBeVisible();
  await page
    .locator('label')
    .filter({ hasText: /^1Password$/ })
    .click();
  await expect(page.getByRole('radio', { name: '1Password' })).toBeChecked();
  // Its export carries no passkey, as D321 has the import say (D326).
  await expect(
    page.getByText(
      'A 1Password export carries no passkey. Create each one again on its site, then remove the old one there.',
    ),
  ).toBeVisible();
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('file-continue').click();
  const shown = page.getByTestId('import-preview');
  await expect(shown).toContainText(
    /Items to import into a new folder, Imported from 1Password .+: 3\./,
  );
  await expect(shown).toContainText('Attachments imported: 3.');
  await expect(page.getByTestId('import-attachments-unlinked')).toHaveCount(0);
  await expect(page.getByTestId('import-attachments-size')).toHaveCount(0);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByTestId('import-result').getByRole('status')).toContainText(
    /Items imported into Imported from 1Password .+: 3\./,
  );

  await toList(page);
  await page.getByRole('button', { name: /^Imported from 1Password / }).click();
  await page
    .getByRole('button', { name: /^Personal/ })
    .first()
    .click();
  await button(page, 'bv-fixture-1p-login').click();
  await expect(page.getByTestId('attachment-file')).toHaveCount(2);
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download: relatório final.txt' }).click();
  const download = await saved;
  // WebKit on macOS gives the name decomposed (NFD), as the file system writes it.
  expect(download.suggestedFilename().normalize('NFC')).toBe('relatório final.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(
    'BlindVault 1Password fixture: a second attachment, its name with a space and an accent.\n',
  );

  // Nothing read from the file reaches IndexedDB or localStorage (§18, CRYPTO-INV-001, D321).
  const stored = await storedPlaintext(page, [
    'the Document item bv-fixture-1p-doc',
    'an attachment of the Login',
    'a second attachment, its name',
    'bv-fixture-1p-password',
    'bv-fixture-1p-user',
    'relatório final',
  ]);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);
});
