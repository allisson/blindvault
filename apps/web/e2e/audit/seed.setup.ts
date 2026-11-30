// The screen audit of D312–D318: every screen of the web app at 375, 800 and 1280 px in English and
// at 375 px in pt-BR, in both themes, captured as PNGs next to the checks axe and the DOM make on
// each, and laid out beside the prototype's artboards in contact sheets. It is not part of the test
// run (playwright.config.ts): it checks nothing, it only walks the screens with made-up data and
// writes down what it measured. Run it again when a screen changes:
//
//   pnpm --filter @blindvault/web audit:capture
//
// Output, in apps/web/audit-results/capture/ (not committed):
//   <run>/<state>-<theme>.png   the viewport of a state; runs are en-375, en-800, en-1280, pt-375
//   checks.jsonl                one line per run and state: axe's violations in each theme, the
//                               horizontal overflow, the clipped texts and the overlapping controls
//   skips.jsonl                 a state a run could not reach, and why
//   sheets/<theme>/<state>.png  the runs and the prototype's artboard side by side
//
// This file is the setup project, which runs first: it clears the output, then makes the vault the
// runs open copies of (a vault made through the screens with folders, items, an attachment, a
// trashed item and an item with a history, a paired pair, a restored device, a vault with a stored
// passkey and a backup of the first), saving each as a storage state with its IndexedDB. The other
// files are the runs (`*.audit.ts`) and the sheets. lib/ holds the pieces they share.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { MEMLIMIT } from '@blindvault/crypto';
import { type ItemInput } from '@blindvault/vault';
import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';

import {
  checkSameNetwork,
  createVault,
  openSettingsPage,
  openVault,
  startScreen,
  toList,
} from '../create';
import { buildVault, install } from '../load-fixture';
import { fillPassword } from '../password';
import { OUT, PASSWORD_A, PASSWORD_B, SEED, TOTP } from './lib/env';

// Four vault creations, a pairing, a restore and an export, each with Argon2id at about 1 s (D9).
test.setTimeout(600_000);

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function device(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  return page;
}

/** The state of a context, with IndexedDB and no language chosen: a run picks its own. */
async function save(context: BrowserContext, name: string): Promise<void> {
  const state = await context.storageState({ indexedDB: true });
  for (const origin of state.origins) {
    origin.localStorage = origin.localStorage.filter(
      (entry) => entry.name !== 'blindvault.language',
    );
  }
  writeFileSync(`${SEED}${name}.json`, JSON.stringify(state));
}

async function folder(page: Page, name: string) {
  await button(page, 'New folder').click();
  await page.getByTestId('folder-name').fill(name);
  await button(page, 'Create').click();
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
}

interface Item {
  readonly template: string;
  readonly title: string;
  readonly folder: string;
  readonly fields?: Readonly<Record<string, string>>;
  readonly totp?: string;
  readonly tags?: string;
}

const ITEMS: readonly Item[] = [
  {
    template: 'Login',
    title: 'Harbor Credit Union',
    folder: 'Finance',
    fields: {
      Username: 'ana.lima.7731',
      Password: 'Tulip-Orbit-5528-Granite',
      Website: 'https://harbor.example',
    },
    tags: 'bank',
  },
  {
    template: 'Payment card',
    title: 'Travel card',
    folder: 'Finance',
    fields: { Cardholder: 'Ana Lima' },
  },
  {
    template: 'Developer credential',
    title: 'Cloud API key',
    folder: 'Work',
    fields: { Provider: 'Example Cloud', 'Key ID': 'AKEX4R7Q2M' },
  },
  { template: 'Secure note', title: 'Office Wi-Fi', folder: 'Work' },
  {
    template: 'Document',
    title: 'Passport',
    folder: 'Personal',
    fields: { 'Full name': 'Ana Lima' },
  },
  { template: 'Secure note', title: 'Home alarm code', folder: 'Personal' },
  {
    template: 'Login',
    title: 'GitHub',
    folder: 'Work',
    fields: {
      Username: 'ana.lima',
      Password: 'Velvet-Comet-8841-Basalt',
      Website: 'https://github.com/login',
    },
    totp: TOTP,
    tags: 'dev, 2fa',
  },
];

async function item(page: Page, i: Item) {
  await button(page, 'New item').click();
  await button(page, i.template).click();
  await page.getByTestId('item-title').fill(i.title);
  await page.getByTestId('item-folder').selectOption({ label: i.folder });
  for (const [label, value] of Object.entries(i.fields ?? {}))
    await page.getByTestId(`input-${label}`).fill(value);
  if (i.totp) {
    await page.getByTestId('add-field').click();
    await page.getByTestId('add-field-totp').click();
    await page.getByTestId('custom-label').fill('2FA');
    await page.getByTestId('input-2FA').fill(i.totp);
  }
  if (i.tags) await page.getByTestId('item-tags').fill(i.tags);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: i.title, level: 1 })).toBeVisible();
}

/** What the vault holds besides ITEMS: a file attached, an item in the trash, an item edited. */
async function more(page: Page) {
  await button(page, 'New item').click();
  await button(page, 'Secure note').click();
  await page.getByTestId('item-title').fill('Lease');
  await page.getByTestId('item-folder').selectOption({ label: 'Personal' });
  await page.getByTestId('attachment-input').setInputFiles({
    name: 'lease.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('Lease of flat 7731, signed by both parties'),
  });
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Lease', level: 1 })).toBeVisible();

  await button(page, 'New item').click();
  await button(page, 'Secure note').click();
  await page.getByTestId('item-title').fill('Old router');
  await page.getByTestId('item-folder').selectOption({ label: 'Personal' });
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Old router', level: 1 })).toBeVisible();
  await button(page, 'More actions').click();
  await button(page, 'Move to trash').click();

  // A second version of Harbor Credit Union, so its history has two.
  await button(page, 'All items').click();
  await page
    .getByRole('button', { name: /Harbor Credit Union/ })
    .first()
    .click();
  await button(page, 'Edit').click();
  await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Basalt');
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Harbor Credit Union', level: 1 })).toBeVisible();
}

/** The passkey of the vault that holds one (passkey-field.spec.ts). */
const LOGIN_WITH_PASSKEY: ItemInput = {
  templateId: 'login',
  templateVersion: 1,
  title: 'Lantern Mail',
  fields: [
    { type: 'text', role: 'username', value: 'rui.costa' },
    {
      type: 'passkey',
      value: {
        privateKey: Uint8Array.from([
          ...[0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22],
          ...[0x04, 0x20],
          ...new Uint8Array(32).fill(0xc7),
        ]),
        credentialId: new Uint8Array(16).fill(0x5e),
        rpId: 'mail.lantern.example',
        userHandle: new Uint8Array(16).fill(0xab),
        userName: 'rui.costa@lantern.example',
        createdAt: Date.UTC(2026, 8, 21, 12),
      },
    },
  ],
  tags: [],
};

/** Pairs a new device with `a` through the numbers both compare; returns the new one, in its vault. */
async function pair(browser: Browser, a: Page): Promise<Page> {
  await openSettingsPage(a, 'devices');
  await button(a, 'Pair a device…').click();
  await checkSameNetwork(a);
  await fillPassword(a.getByTestId('invite-password'), PASSWORD_A);
  await button(a, 'Continue').click();
  const offer = a.getByTestId('pairing-text');
  await expect(offer).not.toHaveValue('', { timeout: 30_000 });

  const b = await device(browser);
  await startScreen(b);
  await button(b, 'Pair with an existing device').click();
  await fillPassword(b.getByTestId('new-password'), PASSWORD_B);
  await fillPassword(b.getByTestId('confirm-password'), PASSWORD_B);
  await checkSameNetwork(b);
  await button(b, 'Continue').click();
  await b.getByTestId('pairing-paste').fill(await offer.inputValue(), { timeout: 30_000 });
  await button(b, 'Show my response').click();
  const answer = b.getByTestId('pairing-text');
  await expect(answer).not.toHaveValue('', { timeout: 30_000 });
  await a.getByTestId('pairing-paste').fill(await answer.inputValue());
  await button(a, 'Connect').click();
  await expect(a.getByTestId('pairing-sas')).toHaveText(/^\d{3} \d{3}$/, { timeout: 30_000 });
  await expect(b.getByTestId('pairing-sas')).toHaveText(/^\d{3} \d{3}$/, { timeout: 30_000 });
  await button(a, 'Yes, it is the same').click();
  await button(b, 'Yes, it is the same').click();
  await openVault(b);
  await expect(a.getByTestId('pairing-done')).toContainText('holds the vault now', {
    timeout: 60_000,
  });
  await button(a, 'Finish').click();
  await toList(a);
  return b;
}

test('seed', async ({ browser }) => {
  rmSync(OUT, { recursive: true, force: true });
  rmSync(SEED, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SEED, { recursive: true });

  // The vault the runs open copies of, saved before anything is exported or paired.
  const a = await device(browser);
  const words = await createVault(a, PASSWORD_A);
  for (const name of ['Finance', 'Personal', 'Work']) await folder(a, name);
  for (const i of ITEMS) await item(a, i);
  await more(a);
  await toList(a);
  await save(a.context(), 'vault');

  // A backup of it, which the restore, the merge and the restored device feed on.
  await openSettingsPage(a, 'backup');
  await a.getByTestId('backup-password').fill(PASSWORD_A);
  const [download] = await Promise.all([
    a.waitForEvent('download', { timeout: 60_000 }),
    button(a, 'Export').click(),
  ]);
  writeFileSync(`${SEED}backup.bvault`, await readFile(await download.path()));
  writeFileSync(`${SEED}phrase.json`, JSON.stringify(words));
  await toList(a);

  // A device that restored that backup: unregistered, to be re-admitted.
  const restored = await device(browser);
  await startScreen(restored);
  await button(restored, 'Restore from a backup').click();
  await restored.getByTestId('restore-file').setInputFiles(`${SEED}backup.bvault`);
  await restored.getByTestId('file-continue').click();
  await restored.getByTestId('restore-phrase').fill(words.join(' '));
  await button(restored, 'Open the backup').click();
  await fillPassword(restored.getByTestId('new-password'), PASSWORD_B);
  await fillPassword(restored.getByTestId('confirm-password'), PASSWORD_B);
  await button(restored, 'Restore').click();
  await openVault(restored);
  await save(restored.context(), 'restored-b');
  await restored.context().close();

  // A pair: both ends, each in its own vault.
  const b = await pair(browser, a);
  await save(a.context(), 'paired-a');
  await save(b.context(), 'paired-b');
  await b.context().close();
  await a.context().close();

  // A vault with a stored passkey, built in Node and written into IndexedDB.
  const fixture = await buildVault(PASSWORD_A, { opslimit: 3, memlimit: MEMLIMIT }, 0, 0, [
    LOGIN_WITH_PASSKEY,
  ]);
  const stored = await device(browser);
  await install(stored, fixture);
  await save(stored.context(), 'passkey');
  await stored.context().close();
});
