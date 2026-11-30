// The start, creation, unlock and error screens of the screen audit (see seed.setup.ts).

import { readFileSync } from 'node:fs';

import { type Frame, type Page, expect } from '@playwright/test';

import { formAlert } from '../alerts';
import { PAIRING_URL } from '../../playwright.config';
import { fillPassword } from '../password';
import { attempt, snap, test } from './lib/audit';
import { PASSWORD_A, SEED } from './lib/env';
import { reopen, unlocked } from './lib/flow';
import { L } from './lib/i18n';
import {
  answerConfirmation,
  backButton,
  btn,
  lockApp,
  openVault,
  readWords,
  startScreen,
  tid,
} from './lib/ui';

/** Safari in a plain tab, which advises installing the app first (D103, D198). */
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

test('the starts, creation, unlock and its ways out', async ({ open }) => {
  const page = await open();
  const home = async () => {
    await page.goto('/');
    await startScreen(page);
  };

  await attempt(
    ['start'],
    async () => {
      await startScreen(page);
      await snap(page, 'start', 'Main');
    },
    home,
  );
  await attempt(
    ['preview-note'],
    async () => {
      await tid(page, 'preview-badge').click();
      await expect(tid(page, 'preview-banner')).toBeVisible();
      await snap(page, 'preview-note');
      await page.keyboard.press('Escape');
    },
    home,
  );
  await attempt(
    ['about-start'],
    async () => {
      await btn(page, 'About').click();
      await expect(page.getByRole('heading', { name: L('About BlindVault') })).toBeVisible();
      await snap(page, 'about-start', 'Sobre');
      await backButton(page).click();
    },
    home,
  );
  await attempt(
    ['join-1'],
    async () => {
      await btn(page, 'Pair with an existing device').click();
      await expect(tid(page, 'new-password')).toBeVisible();
      await snap(page, 'join-1');
      await btn(page, 'Cancel').click();
    },
    home,
  );

  await attempt(
    [
      'create-1',
      'create-2',
      'create-2-wrong',
      'create-3',
      'create-3-filled',
      'ready',
      'empty-vault',
    ],
    async () => {
      await startScreen(page);
      await btn(page, 'Create a new vault').click();
      const words = await readWords(page);
      await snap(page, 'create-1', 'Criar-1');
      await btn(page, 'I wrote them down').click();
      await expect(page.locator('[data-testid^="confirm-word-"]')).toHaveCount(3);
      await snap(page, 'create-2', 'Criar-2');
      await answerConfirmation(page, words, true);
      await expect(formAlert(page)).toBeVisible();
      await snap(page, 'create-2-wrong');
      // A wrong answer goes back to the phrase.
      await btn(page, 'I wrote them down').click();
      await answerConfirmation(page, words);
      await expect(tid(page, 'new-password')).toBeVisible();
      await snap(page, 'create-3', 'Criar-3');
      await tid(page, 'new-password').fill(PASSWORD_A);
      await tid(page, 'confirm-password').fill(PASSWORD_A);
      await btn(page, 'Show password').first().click();
      await snap(page, 'create-3-filled');
      await btn(page, 'Create vault').click();
      await expect(tid(page, 'ready')).toBeVisible({ timeout: 60_000 });
      await snap(page, 'ready', 'Criar-pronto');
      await openVault(page);
      await snap(page, 'empty-vault', 'Primeiros-passos');
    },
  );

  // The vault is locked from here on, and each way out is left by reloading.
  const locked = async () => {
    await page.reload();
    await expect(tid(page, 'unlock-password')).toBeVisible();
  };
  await attempt(
    ['unlock', 'unlock-wrong', 'forgot'],
    async () => {
      await lockApp(page);
      await expect(tid(page, 'unlock-password')).toBeVisible();
      await snap(page, 'unlock', 'Desbloquear');
      await fillPassword(tid(page, 'unlock-password'), 'wrong-password-1234');
      await btn(page, 'Unlock').click();
      await expect(
        page.getByText(L('Wrong password. Check caps lock and the keyboard layout.')),
      ).toBeVisible({ timeout: 60_000 });
      await snap(page, 'unlock-wrong', 'Desbloquear-erro');
      await btn(page, 'Forgot the password?').click();
      await expect(tid(page, 'reset-phrase')).toBeVisible();
      await snap(page, 'forgot', 'Esqueci');
    },
    locked,
  );
  await locked();
  await attempt(
    ['replace-from-unlock'],
    async () => {
      await btn(page, 'Replace with a backup…').click();
      await expect(tid(page, 'replace-warning')).toBeVisible();
      await snap(page, 'replace-from-unlock', 'Substituir');
    },
    locked,
  );
  await locked();
  await attempt(
    ['erase-from-unlock'],
    async () => {
      await btn(page, 'Erase this vault from this device…').click();
      await expect(tid(page, 'erase-warning')).toBeVisible();
      await snap(page, 'erase-from-unlock');
    },
    locked,
  );
  await locked();
  await attempt(['other-window'], async () => {
    const second = await page.context().newPage();
    await second.goto('/');
    await expect(second.getByText(L('BlindVault is open in another window.'))).toBeVisible();
    await snap(second, 'other-window', 'Outra-janela');
  });
});

test('the advice to install first', async ({ open }) => {
  const page = await open(undefined, { userAgent: SAFARI });
  await attempt(['install'], async () => {
    await expect(page.getByRole('heading', { name: L('Install BlindVault first') })).toBeVisible();
    await snap(page, 'install', 'Instalar');
  });
});

test('restoring a backup', async ({ open }) => {
  const page = await open();
  const words = JSON.parse(readFileSync(`${SEED}phrase.json`, 'utf8')) as string[];
  await attempt(['restore-1', 'restore-2', 'restore-3'], async () => {
    await startScreen(page);
    await btn(page, 'Restore from a backup').click();
    await expect(tid(page, 'restore-file')).toBeAttached();
    await snap(page, 'restore-1', 'Restaurar');
    await tid(page, 'restore-file').setInputFiles(`${SEED}backup.bvault`);
    await tid(page, 'file-continue').click();
    await expect(tid(page, 'restore-phrase')).toBeVisible();
    await snap(page, 'restore-2', 'Restaurar-2');
    await tid(page, 'restore-phrase').fill(words.join(' '));
    await btn(page, 'Open the backup').click();
    await expect(tid(page, 'restore-opened')).toBeVisible({ timeout: 60_000 });
    await expect(tid(page, 'new-password')).toBeVisible();
    await snap(page, 'restore-3', 'Restaurar-3');
  });
});

/** A page of another origin that frames the app, which refuses to open in a frame (D83, D193). */
function framer(src: string): string {
  return `<!doctype html><title>framer</title><body style="margin:0"><iframe src="${src}" style="border:0;width:100vw;height:100vh"></iframe></body>`;
}

async function appFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() =>
      page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith(PAIRING_URL)),
    )
    .toBeTruthy();
  const frame = page
    .frames()
    .find((f) => f !== page.mainFrame() && f.url().startsWith(PAIRING_URL));
  if (!frame) throw new Error('no app frame');
  return frame;
}

test('the app inside a frame of another origin', async ({ open }) => {
  const page = await open(undefined, { goto: false });
  await attempt(['framed'], async () => {
    // Chromium's Local Network Access blocks a public page from framing a loopback one unless allowed.
    await page.context().grantPermissions(['local-network-access']);
    const outside = `${PAIRING_URL.replace('127.0.0.1', 'localhost')}/framer.html`;
    await page.route(outside, (route) =>
      route.fulfill({ contentType: 'text/html', body: framer(`${PAIRING_URL}/`) }),
    );
    await page.goto(outside);
    const frame = await appFrame(page);
    await expect(page.frameLocator('iframe').getByTestId('framed')).toBeVisible();
    await snap(page, 'framed', 'Moldura', frame);
  });
});

test('a render error', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(
    ['error'],
    async () => {
      // The list sorts with Intl.Collator on every render: breaking it makes the next render throw.
      await page.evaluate(() => {
        Intl.Collator = function () {
          throw new Error('render failure for the audit');
        } as unknown as typeof Intl.Collator;
      });
      await tid(page, 'search').fill('A');
      await expect(tid(page, 'crash')).toBeVisible();
      await snap(page, 'error', 'Erro');
    },
    reopen(page),
  );
});
