// The vault and its items in the screen audit (see seed.setup.ts), each part on a copy of the saved
// vault of its own.

import { expect } from '@playwright/test';

import { attempt, snap, test } from './lib/audit';
import { TOTP } from './lib/env';
import { reopen, unlocked } from './lib/flow';
import { L, fill } from './lib/i18n';
import {
  art,
  btn,
  copyButtons,
  layout,
  openFolder,
  openItem,
  openNotices,
  openTrash,
  showFolderPane,
  tid,
  toList,
} from './lib/ui';

test('the list and each kind of item', async ({ open }) => {
  const page = await unlocked(open);
  const again = reopen(page);

  await attempt(
    ['list'],
    async () => {
      // On a wide layout the list has an item open beside it.
      if (layout(page) !== 'mobile') await openItem(page, 'GitHub');
      await snap(
        page,
        'list',
        art(page, { mobile: 'Cofre-celular', tablet: 'Tablet', desktop: 'Cofre' }),
      );
    },
    again,
  );

  const kinds: readonly (readonly [string, string, string | undefined])[] = [
    ['item-login-totp', 'GitHub', 'Item-celular'],
    ['item-card', 'Travel card', undefined],
    ['item-document', 'Passport', undefined],
    ['item-note', 'Office Wi-Fi', undefined],
    ['item-devcred', 'Cloud API key', undefined],
    ['item-attachments', 'Lease', 'Item-anexos'],
  ];
  for (const [state, title, artboard] of kinds) {
    await attempt(
      [state],
      async () => {
        await openItem(page, title);
        if (state === 'item-login-totp') await expect(tid(page, 'totp-ring')).toBeVisible();
        if (state === 'item-attachments') await expect(tid(page, 'attachment-file')).toBeVisible();
        await snap(page, state, artboard);
      },
      again,
    );
  }

  await attempt(
    ['item-actions', 'copy-toast'],
    async () => {
      await openItem(page, 'GitHub');
      await btn(page, 'More actions').click();
      await expect(btn(page, 'Move to trash')).toBeVisible();
      await snap(page, 'item-actions', 'Sheet-acoes');
      await page.keyboard.press('Escape');
      await expect(btn(page, 'Move to trash')).toBeHidden();
      await copyButtons(page).first().click();
      await expect(tid(page, 'toast')).toBeVisible();
      await snap(
        page,
        'copy-toast',
        art(page, {
          mobile: 'Toast-celular',
          tablet: 'Toast-computador',
          desktop: 'Toast-computador',
        }),
      );
    },
    again,
  );
});

test('the tablet drawer, the sheets, the notices and the search', async ({ open }) => {
  const page = await unlocked(open);
  const again = reopen(page);

  if (layout(page) === 'tablet') {
    await attempt(
      ['tablet-drawer'],
      async () => {
        await btn(page, 'Menu').click();
        await expect(btn(page, 'All items')).toBeVisible();
        await snap(page, 'tablet-drawer', 'Tablet-gaveta');
        await page.keyboard.press('Escape');
      },
      again,
    );
  }
  if (layout(page) !== 'desktop') {
    await attempt(
      ['type-filter'],
      async () => {
        await toList(page);
        await tid(page, 'type-pill').click();
        await expect(page.getByRole('group', { name: L('Filter by type') })).toBeVisible();
        await snap(page, 'type-filter', 'Sheet-filtro');
        await page.keyboard.press('Escape');
      },
      again,
    );
  }
  if (layout(page) === 'mobile') {
    await attempt(
      ['folder-sheet'],
      async () => {
        await toList(page);
        await tid(page, 'folder-pill').click();
        await expect(page.getByRole('navigation', { name: L('Folders') })).toBeVisible();
        await snap(page, 'folder-sheet');
        await page.keyboard.press('Escape');
      },
      again,
    );
  }
  await attempt(
    ['notices'],
    async () => {
      await toList(page);
      await openNotices(page);
      await snap(
        page,
        'notices',
        art(page, { mobile: 'Avisos-celular', tablet: 'Avisos', desktop: 'Avisos' }),
      );
    },
    again,
  );
  await attempt(
    ['search-results', 'search-empty'],
    async () => {
      await toList(page);
      await tid(page, 'search').fill('harbor');
      await expect(page.getByRole('region', { name: L('Results') })).toBeVisible();
      await expect(tid(page, 'row-title').first()).toBeVisible();
      await snap(page, 'search-results');
      await tid(page, 'search').fill('zzzq');
      await expect(page.getByText(/zzzq/)).toBeVisible();
      await snap(page, 'search-empty', 'Busca-vazia');
    },
    again,
  );
});

test('a folder: its actions, and an empty one', async ({ open }) => {
  const page = await unlocked(open);
  const again = reopen(page);
  await attempt(
    ['folder-actions'],
    async () => {
      await openFolder(page, 'Work');
      await expect(page.getByRole('heading', { name: 'Work', level: 2 })).toBeVisible();
      await btn(page, 'Folder actions').click();
      await expect(btn(page, 'Move to trash')).toBeVisible();
      await snap(page, 'folder-actions', 'Pasta');
      await page.keyboard.press('Escape');
    },
    again,
  );
  await attempt(['folder-empty'], async () => {
    await showFolderPane(page);
    await btn(page, 'New folder').click();
    await tid(page, 'folder-name').fill('Archive');
    await btn(page, 'Create').click();
    await expect(page.getByRole('heading', { name: 'Archive', level: 2 })).toBeVisible();
    await expect(page.getByText(L('This folder is empty.'))).toBeVisible();
    await snap(page, 'folder-empty');
  });
});

test('the trash, then emptied', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['trash', 'trash-empty'], async () => {
    await openTrash(page);
    await expect(tid(page, 'trash-intro')).toBeVisible();
    await snap(page, 'trash', 'Lixeira');
    await page
      .getByRole('button', { name: /Old router/ })
      .first()
      .click();
    await btn(page, 'Restore from the trash').click();
    await expect(tid(page, 'toast')).toBeVisible();
    await openTrash(page);
    await expect(page.getByText(L('The trash is empty.'))).toBeVisible();
    await snap(page, 'trash-empty');
  });
});

test('an item with a history, and a version restored', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['history', 'history-restore'], async () => {
    const title = 'Harbor Credit Union';
    await openItem(page, title);
    await btn(page, 'History').first().click();
    await expect(
      page.getByRole('heading', { name: fill('History of {title}', { title }), level: 1 }),
    ).toBeVisible();
    await snap(page, 'history', 'Historico');
    // The same screen with a version's Restore button reached, as the prototype shows it.
    await btn(page, 'Restore this version').last().focus();
    await snap(page, 'history-restore', 'Historico-restaurar');
  });
});

test('a new item: the templates, the generator and a refused save', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['new-item', 'editor-generator', 'generator-words', 'editor-error'], async () => {
    await toList(page);
    await btn(page, 'New item').click();
    await expect(btn(page, 'Login')).toBeVisible();
    await snap(page, 'new-item', 'Novo-item');
    await btn(page, 'Login').click();
    await tid(page, 'item-title').fill('Example Shop');
    await btn(page, 'Generate').click();
    const dialog = page.getByRole('dialog');
    await expect(tid(page, 'generator-entropy')).toBeVisible();
    await snap(page, 'editor-generator', 'Editor');
    await dialog.locator('label', { has: page.getByRole('radio', { name: L('Words') }) }).click();
    await expect(tid(page, 'generator-words-slider')).toBeVisible();
    await snap(page, 'generator-words', 'Gerador-palavras');
    await page.keyboard.press('Escape');
    await tid(page, 'item-title').fill('');
    await btn(page, 'Save').click();
    await expect(page.getByText(L('Enter a title.'))).toBeVisible();
    await snap(page, 'editor-error');
  });
});

test('an item edited: unsaved changes and the discard', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['editor-unsaved', 'discard'], async () => {
    await openItem(page, 'GitHub');
    await btn(page, 'Edit').click();
    await tid(page, 'item-title').fill('GitHub (work)');
    await expect(tid(page, 'unsaved')).toBeVisible();
    await snap(page, 'editor-unsaved');
    await btn(page, 'Cancel').click();
    await expect(tid(page, 'discard-confirm')).toBeVisible();
    await snap(page, 'discard', 'Descartar');
  });
});

test('an item with a TOTP and an attachment, in the editor', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['editor-totp-attachments'], async () => {
    await toList(page);
    await btn(page, 'New item').click();
    await btn(page, 'Login').click();
    await tid(page, 'item-title').fill('Example Shop');
    await tid(page, 'add-field').click();
    await tid(page, 'add-field-totp').click();
    await tid(page, 'custom-label').fill('2FA');
    await tid(page, 'input-2FA').fill(TOTP);
    await tid(page, 'attachment-input').setInputFiles({
      name: 'receipt.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('Receipt 7731'),
    });
    await expect(tid(page, 'attachment-file')).toBeVisible();
    await snap(page, 'editor-totp-attachments', 'Editor-totp-anexos');
  });
});

test('a stored passkey, shown and removed', async ({ open }) => {
  const page = await unlocked(open, 'passkey');
  await attempt(['item-passkey', 'remove-passkey'], async () => {
    await openItem(page, 'Lantern Mail');
    await expect(tid(page, 'passkey')).toBeVisible();
    await snap(page, 'item-passkey', 'Passkey-item');
    await btn(page, 'Edit').click();
    await btn(tid(page, 'passkey-field'), 'Remove').click();
    await expect(tid(page, 'passkey-remove-confirm')).toBeVisible();
    await snap(page, 'remove-passkey', 'Remover-passkey');
  });
});
