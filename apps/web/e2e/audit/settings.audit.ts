// Settings in the screen audit (see seed.setup.ts): the index and its pages, the setup of a
// passkey, import, merge, regeneration of the phrase, re-founding and erasing, each on a copy of
// the saved vault of its own.

import { readFileSync } from 'node:fs';

import { type Page, expect } from '@playwright/test';

import { attempt, snap, test } from './lib/audit';
import { PASSWORD_A, SEED } from './lib/env';
import { reopen, unlocked } from './lib/flow';
import { L } from './lib/i18n';
import {
  type SettingsPageName,
  answerConfirmation,
  art,
  layout,
  backButton,
  btn,
  openNotices,
  openSettings,
  openSettingsPage,
  readWords,
  tid,
  toList,
} from './lib/ui';

const phrase = () => JSON.parse(readFileSync(`${SEED}phrase.json`, 'utf8')) as string[];

test('the index and the pages of Settings', async ({ open }) => {
  const page = await unlocked(open);
  const again = async () => {
    await reopen(page)();
    await openSettings(page);
  };
  await attempt(
    ['settings'],
    async () => {
      await openSettings(page);
      await snap(
        page,
        'settings',
        art(page, {
          mobile: 'Configuracoes-celular',
          tablet: 'Configuracoes',
          desktop: 'Configuracoes',
        }),
      );
    },
    again,
  );

  const pages: readonly (readonly [string, SettingsPageName, string | undefined])[] = [
    ['appearance', 'appearance', 'Aparencia'],
    ['language', 'language', 'Idioma'],
    ['locking', 'locking', 'Bloqueio'],
    ['password', 'password', 'Senha-local'],
    ['recovery', 'recovery', 'Recuperacao'],
    ['backup', 'backup', 'Backup'],
    ['storage', 'storage', 'Este-aparelho'],
    ['risk-zone', 'refound', 'Zona-de-risco'],
    ['about', 'about', 'Sobre'],
  ];
  for (const [state, name, artboard] of pages) {
    await attempt(
      [state],
      async () => {
        if (!(await tid(page, `settings-${name}`).isVisible())) await openSettings(page);
        await tid(page, `settings-${name}`).click();
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        if (name === 'refound') await expect(tid(page, 'risk-refound')).toBeVisible();
        await snap(page, state, artboard);
        await backButton(page).click();
      },
      again,
    );
  }
});

test('the unlock passkey, set up', async ({ open }) => {
  const page = await unlocked(open, 'vault', PASSWORD_A);
  await attempt(['passkey'], async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        ctap2Version: 'ctap2_1',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        hasPrf: true,
        automaticPresenceSimulation: true,
      },
    });
    await openSettingsPage(page, 'passkey');
    await expect(tid(page, 'passkey-password')).toBeVisible();
    await expect(btn(page, 'Set up unlock passkey')).toBeVisible();
    await snap(page, 'passkey', 'Passkey-desbloqueio');
  });
});

test('importing a Bitwarden export', async ({ open }) => {
  const page = await unlocked(open);
  const file = {
    name: 'bitwarden_export.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        encrypted: false,
        folders: [{ id: 'f', name: 'Work' }],
        items: [
          {
            id: '1',
            type: 1,
            name: 'Google',
            folderId: 'f',
            login: { username: 'lucas.prado.4417', password: 'Ember-Quill-8830-Fjord' },
          },
          { id: '2', type: 2, name: 'Wifi', notes: 'Gate code 5512', secureNote: { type: 0 } },
        ],
      }),
    ),
  };
  await attempt(['import-1', 'import-2', 'import-3'], async () => {
    await openSettingsPage(page, 'import');
    await expect(page.getByRole('radio', { name: 'Bitwarden' })).toBeVisible();
    await snap(page, 'import-1', 'Importar-formato');
    await page.getByRole('radio', { name: 'Bitwarden' }).check();
    await tid(page, 'import-file').setInputFiles(file);
    await tid(page, 'file-continue').click();
    await expect(tid(page, 'import-preview')).toBeVisible();
    await snap(page, 'import-2', 'Importar-previa');
    await tid(page, 'import-confirm').click();
    await expect(tid(page, 'import-result')).toBeVisible();
    await snap(page, 'import-3');
  });
});

test('merging a backup of the same vault', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['merge-1', 'merge-2', 'merge-3', 'merge-done'], async () => {
    await openSettingsPage(page, 'merge');
    await expect(tid(page, 'restore-file')).toBeAttached();
    await snap(page, 'merge-1');
    await tid(page, 'restore-file').setInputFiles(`${SEED}backup.bvault`);
    await tid(page, 'file-continue').click();
    await expect(tid(page, 'restore-phrase')).toBeVisible();
    await snap(page, 'merge-2');
    await tid(page, 'restore-phrase').fill(phrase().join(' '));
    await btn(page, 'Open the backup').click();
    await expect(tid(page, 'merge-confirm')).toBeVisible({ timeout: 60_000 });
    await snap(page, 'merge-3', 'Mesclar');
    await btn(page, 'Merge').click();
    await expect(tid(page, 'merge-result')).toBeVisible({ timeout: 60_000 });
    await snap(page, 'merge-done', 'Mesclar-pronto');
  });
});

/** The proof of the user, for the flows that ask for the local password again. */
async function readNewPhrase(page: Page): Promise<string[]> {
  const words = await readWords(page);
  await btn(page, 'I wrote them down').click();
  return words;
}

test('regenerating the Recovery Phrase, step by step', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(
    ['regenerate-1', 'regenerate-2', 'regenerate-3', 'regenerate-4', 'regenerate-5'],
    async () => {
      await openSettingsPage(page, 'recovery');
      await tid(page, 'regenerate-start').click();
      await expect(tid(page, 'regenerate-exposed')).toBeVisible();
      await snap(page, 'regenerate-1', 'Regenerar');
      await btn(page, 'Show the new phrase').click();
      await expect(tid(page, 'recovery-phrase')).toBeVisible();
      await snap(page, 'regenerate-2');
      const words = await readNewPhrase(page);
      await expect(page.locator('[data-testid^="confirm-word-"]')).toHaveCount(3);
      await snap(page, 'regenerate-3');
      await answerConfirmation(page, words);
      await expect(tid(page, 'regenerate-password')).toBeVisible();
      await snap(page, 'regenerate-4');
      await tid(page, 'regenerate-password').fill(PASSWORD_A);
      await btn(page, 'Regenerate').click();
      await expect(tid(page, 'regenerate-done')).toBeVisible({ timeout: 90_000 });
      await snap(page, 'regenerate-5');
    },
  );
});

test('re-founding the vault, step by step', async ({ open }) => {
  const page = await unlocked(open);
  const NEW_PASSWORD = 'harbor-violet-ember-sextant-5820';
  await attempt(
    ['refound-1', 'refound-2', 'refound-3', 'refound-4', 'refound-5', 'refound-notice'],
    async () => {
      await openSettingsPage(page, 'refound');
      await tid(page, 'refound-start').click();
      const refound = tid(page, 'refound');
      await expect(tid(refound, 'refound-warnings')).toBeVisible();
      await snap(page, 'refound-1', 'Refundar');
      await tid(refound, 'refound-understand').check();
      await btn(page, 'Continue').click();
      await expect(tid(refound, 'refound-password')).toBeVisible();
      await snap(page, 'refound-2');
      await tid(refound, 'refound-password').fill(PASSWORD_A);
      await btn(page, 'Confirm').click();
      await expect(tid(page, 'recovery-phrase')).toBeVisible({ timeout: 90_000 });
      await snap(page, 'refound-3');
      const words = await readNewPhrase(page);
      await expect(page.locator('[data-testid^="confirm-word-"]')).toHaveCount(3);
      await snap(page, 'refound-4');
      await answerConfirmation(page, words);
      await expect(tid(refound, 'new-password')).toBeVisible();
      await tid(refound, 'new-password').fill(NEW_PASSWORD);
      await tid(refound, 'confirm-password').fill(NEW_PASSWORD);
      await snap(page, 'refound-5');
      await btn(page, 'Re-found').click();
      // The page stays as it was when it is done; the progress is what goes.
      const working = page.getByText(L('Re-founding the vault…'));
      await expect(working).toBeVisible();
      await expect(working).toBeHidden({ timeout: 120_000 });
      // The notice is on the Notices screen, opened once the re-founding is done; a phone's status
      // line is in its list.
      if (layout(page) === 'mobile') await toList(page);
      await openNotices(page);
      await expect(tid(page, 'refounded')).toBeVisible({ timeout: 60_000 });
      await snap(page, 'refound-notice');
    },
  );
});

test('erasing the vault from this device', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(
    ['erase'],
    async () => {
      await openSettingsPage(page, 'erase');
      await expect(tid(page, 'risk-erase')).toBeVisible();
      await btn(page, 'Erase this vault from this device…').click();
      await expect(tid(page, 'erase-warning')).toBeVisible();
      await snap(page, 'erase', 'Apagar');
    },
    reopen(page),
  );
});
