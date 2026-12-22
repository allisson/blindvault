// The screens of Phase 13 in the screen audit (see seed.setup.ts, D361): favorites and the order of
// the list, Recovery, Password health and Devices, each part on a copy of a saved vault of its own.

import { type BrowserContext, type Page, expect } from '@playwright/test';

import { attempt, snap, test } from './lib/audit';
import { PASSWORD_A } from './lib/env';
import { unlocked } from './lib/flow';
import { L, Ls } from './lib/i18n';
import {
  answerConfirmation,
  art,
  btn,
  layout,
  openDevices,
  openItem,
  openNotices,
  openSettings,
  openSettingsPage,
  readWords,
  switchSettingsPage,
  tid,
  toList,
  unlock,
} from './lib/ui';

const DAY = 24 * 60 * 60 * 1000;

/** Scrolls everything that scrolls to its end, for what a state holds below the viewport. */
async function toEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('*'))
      if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
  });
}

/** The state at its top and, as `<state>-end`, at its end. */
async function snapWhole(page: Page, state: string, artboard?: string): Promise<void> {
  await snap(page, state, artboard);
  await toEnd(page);
  await snap(page, `${state}-end`);
}

async function favorite(page: Page, title: string): Promise<void> {
  await openItem(page, title);
  const star = btn(page, 'Favorite');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
}

/** The list, from a page of Settings too, whose Back ends at its index on a wide layout. */
async function toItems(page: Page): Promise<void> {
  await toList(page);
  if (await btn(page, 'New item').isVisible()) return;
  const all = btn(page, 'All items');
  if (!(await all.isVisible())) await btn(page, 'Menu').click();
  await all.click();
}

async function newLogin(page: Page, title: string, password: string): Promise<void> {
  await toItems(page);
  await btn(page, 'New item').click();
  await btn(page, 'Login').click();
  await tid(page, 'item-title').fill(title);
  await tid(page, `input-${Ls('Password')}`).fill(password);
  await btn(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}

async function backup(page: Page): Promise<void> {
  await tid(page, 'backup-password').fill(PASSWORD_A);
  await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    btn(page, 'Export').click(),
  ]);
}

test('favorites: the star, the section, the filter and none', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['favorites-none'], async () => {
    // A wider layout has the filter only once there is a favorite.
    if (layout(page) !== 'mobile') return;
    await tid(page, 'favorites-pill').click();
    await expect(page.getByText(L('No favorites yet'))).toBeVisible();
    await snap(page, 'favorites-none', 'Favoritos-vazio');
    await btn(page, 'Show all items').click();
  });
  await attempt(['favorite-item', 'favorites-list', 'favorites-filter'], async () => {
    await favorite(page, 'Harbor Credit Union');
    await toList(page);
    await favorite(page, 'GitHub');
    await expect(tid(page, 'toast')).toBeVisible();
    await snap(page, 'favorite-item', 'Item-favorito');
    if (layout(page) === 'mobile') await toList(page);
    await snap(page, 'favorites-list', art(page, { mobile: 'Lista-celular', desktop: 'Lista' }));
    if (layout(page) === 'desktop')
      await page.getByRole('button', { name: new RegExp(`^${Ls('Favorites')} 2$`) }).click();
    else {
      await toList(page);
      await tid(page, 'favorites-pill').click();
    }
    await expect(tid(page, 'row-title')).toHaveCount(2);
    await snap(page, 'favorites-filter');
  });
});

test('a favorite refused on an item with 32 tags', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['favorite-refused'], async () => {
    await openItem(page, 'GitHub');
    await btn(page, 'Edit').click();
    await tid(page, 'item-tags').fill(
      Array.from({ length: 32 }, (_, i) => `t${String(i)}`).join(', '),
    );
    await btn(page, 'Save').click();
    await btn(page, 'Favorite').click();
    await expect(page.getByRole('alert')).toBeVisible();
    await snap(page, 'favorite-refused');
  });
});

test('the order of the list', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['sort-choices', 'sort-changed'], async () => {
    await favorite(page, 'Passport');
    await toList(page);
    await tid(page, 'sort-pill').click();
    const byChange = page.getByRole('radio', { name: L('Last change') });
    await expect(byChange).toBeAttached();
    await snap(page, 'sort-choices', 'Ordenar');
    await byChange.focus();
    await page.keyboard.press('Space');
    await expect(byChange).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(byChange).toBeHidden();
    await snap(page, 'sort-changed');
  });
});

test("a phone's last backup line", async ({ open }) => {
  const page = await unlocked(open, 'vault', PASSWORD_A, {
    // The browser keeps the storage, so no notice takes the line's place (D357).
    prepare: async (context) => {
      await context.addInitScript(() => {
        Object.defineProperty(navigator.storage, 'persisted', {
          value: () => Promise.resolve(true),
        });
      });
    },
  });
  await attempt(['status-line'], async () => {
    await openNotices(page);
    await btn(tid(page, 'backup-reminder'), 'Dismiss').click();
    await toList(page);
    const line = tid(page, 'status-line').or(tid(page, 'status-backup'));
    if (layout(page) !== 'tablet') await expect(line.first()).toBeVisible();
    await snap(page, 'status-line');
  });
});

test('Settings, down to its last rows', async ({ open }) => {
  const page = await unlocked(open);
  await attempt(['settings-index', 'settings-index-end'], async () => {
    await openSettings(page);
    await expect(tid(page, 'settings-copies')).toBeAttached();
    await snapWhole(page, 'settings-index', art(page, { desktop: 'Configuracoes' }));
  });
});

test('Recovery: only this device, a recent backup, then one for the previous phrase', async ({
  open,
}) => {
  const page = await unlocked(open);
  const headline = tid(page, 'copies-headline');
  await attempt(
    [
      'recovery-only-this',
      'recovery-only-this-end',
      'recovery-backup',
      'recovery-backup-end',
      'recovery-previous',
      'recovery-previous-end',
    ],
    async () => {
      await openSettingsPage(page, 'copies');
      await expect(headline).toHaveAttribute('data-headline', 'only-this');
      await snapWhole(
        page,
        'recovery-only-this',
        art(page, { mobile: 'Recuperacao-so-este', tablet: 'Recuperacao-tablet' }),
      );
      await switchSettingsPage(page, 'backup');
      await backup(page);
      await switchSettingsPage(page, 'copies');
      await expect(headline).toHaveAttribute('data-headline', 'copy');
      await snapWhole(page, 'recovery-backup');
      await switchSettingsPage(page, 'recovery');
      await tid(page, 'regenerate-start').click();
      await btn(page, 'Show the new phrase').click();
      const words = await readWords(page);
      await btn(page, 'I wrote them down').click();
      await answerConfirmation(page, words);
      await tid(page, 'regenerate-password').fill(PASSWORD_A);
      await btn(page, 'Regenerate').click();
      await expect(tid(page, 'regenerate-done')).toBeVisible({ timeout: 90_000 });
      await tid(page, 'wizard-close').click();
      await switchSettingsPage(page, 'copies');
      await expect(headline).toHaveAttribute('data-headline', 'earlier-phrase');
      await snapWhole(page, 'recovery-previous', 'Recuperacao-frase-antiga');
    },
  );
});

test('Recovery with another device, recent and overdue', async ({ open }) => {
  const page = await unlocked(open, 'paired-a');
  await attempt(
    ['recovery-device', 'recovery-device-end', 'recovery-overdue', 'recovery-overdue-end'],
    async () => {
      await openSettingsPage(page, 'copies');
      await snapWhole(page, 'recovery-device', art(page, { desktop: 'Main' }));
      const later = await open('paired-a', { goto: false });
      await later.clock.setSystemTime(Date.now() + 40 * DAY);
      await later.goto('/');
      await unlock(later);
      await openSettingsPage(later, 'copies');
      await expect(tid(later, 'copies-headline')).toHaveAttribute('data-headline', 'only-this');
      await snapWhole(later, 'recovery-overdue');
    },
  );
});

/**
 * Keeps the strength worker from answering once `<html>` has `data-held`, since the start screen
 * waits for its first answer (D191), or makes it fail (password-health.spec.ts).
 */
function worker(how: 'hold' | 'fail'): (context: BrowserContext) => Promise<void> {
  return async (context) => {
    await context.addInitScript((how) => {
      const Native = window.Worker;
      window.Worker = class extends Native {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (!String(url).includes('strength.worker')) return;
          const post = this.postMessage.bind(this) as (message: unknown) => void;
          this.postMessage = (message: unknown) => {
            if (how === 'fail')
              setTimeout(() => this.dispatchEvent(new Event('error', { cancelable: true })));
            else if (!document.documentElement.hasAttribute('data-held')) post(message);
          };
        }
      };
    }, how);
  };
}

test('Password health: none, both lists, the detail, and nothing to check', async ({ open }) => {
  const page = await unlocked(open);
  const finished = () =>
    expect(tid(page, 'health')).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
  await attempt(['health-none', 'health-lists', 'health-lists-end', 'item-repeated'], async () => {
    await openSettingsPage(page, 'health');
    await finished();
    await snap(page, 'health-none', 'Saude-vazia');
    await newLogin(page, 'Corner Forum', 'password1');
    await newLogin(page, 'A login with quite a long title for a narrow phone screen', 'abc123');
    await newLogin(page, 'Atlas Travel', 'Velvet-Comet-8841-Basalt');
    await toList(page);
    await openSettingsPage(page, 'health');
    await finished();
    await snapWhole(
      page,
      'health-lists',
      art(page, { mobile: 'Saude-celular', tablet: 'Saude', desktop: 'Saude' }),
    );
    await toItems(page);
    await openItem(page, 'Atlas Travel');
    await expect(tid(page, 'repeated-note')).toBeVisible();
    await snap(page, 'item-repeated', 'Item-repetida');
  });
  await attempt(['health-no-logins'], async () => {
    // Its one login holds a passkey and no password.
    const passkey = await unlocked(open, 'passkey');
    await openSettingsPage(passkey, 'health');
    await expect(passkey.getByText(L('No login with a password'))).toBeVisible();
    await snap(passkey, 'health-no-logins');
  });
});

test('Password health while it runs, and when it fails', async ({ open }) => {
  await attempt(['health-running', 'health-failed'], async () => {
    const held = await unlocked(open, 'vault', PASSWORD_A, { prepare: worker('hold') });
    await held.evaluate(() => {
      document.documentElement.setAttribute('data-held', '');
    });
    await openSettingsPage(held, 'health');
    await expect(tid(held, 'health-progress')).toBeVisible();
    await snap(held, 'health-running');
    const failed = await unlocked(open, 'vault', PASSWORD_A, { prepare: worker('fail') });
    await openSettingsPage(failed, 'health');
    await expect(tid(failed, 'health-failed')).toBeVisible();
    await snap(failed, 'health-failed');
  });
});

test('Devices, down to Re-admit, alone and with another', async ({ open }) => {
  await attempt(['devices-alone', 'devices-alone-end'], async () => {
    const alone = await unlocked(open);
    await openDevices(alone);
    await snapWhole(alone, 'devices-alone', 'Aparelhos-um');
  });
  await attempt(['devices-list', 'devices-list-end'], async () => {
    const page = await unlocked(open, 'paired-a');
    await openDevices(page);
    await expect(tid(page, 'device')).toHaveCount(2);
    await snapWhole(page, 'devices-list', art(page, { mobile: 'Aparelhos-celular' }));
  });
});
