// The helpers of e2e/create.ts and lock.ts that name things in English, in the language of the run
// (L in i18n.ts), and the walks the audit repeats. The data test ids do not change with the language.

import { type Locator, type Page, expect } from '@playwright/test';

import { unlockedSign } from '../../create';
import { fillPassword } from '../../password';
import { PASSWORD_A } from './env';
import { L, anyOf, escapeRegExp, pattern, variants } from './i18n';

export type Scope = Page | Locator;
export type Layout = 'mobile' | 'tablet' | 'desktop';

export function layout(page: Page): Layout {
  const width = page.viewportSize()?.width ?? 1280;
  return width < 640 ? 'mobile' : width < 1024 ? 'tablet' : 'desktop';
}

/** The artboard of a state that has one per layout. */
export function art(page: Page, names: Partial<Record<Layout, string>>): string | undefined {
  return names[layout(page)];
}

export function btn(scope: Scope, en: string): Locator {
  return scope.getByRole('button', { name: L(en), exact: true });
}

export function tid(scope: Scope, id: string): Locator {
  return scope.getByTestId(id);
}

/** The copy buttons of a field: "Copy: Password". */
export function copyButtons(page: Page): Locator {
  const copy = variants('Copy').map(escapeRegExp).join('|');
  return page.getByRole('button', { name: new RegExp(`^(?:${copy}): `) });
}

/** Back, which on a desktop's pages also names the screen it leads to. */
export function backButton(page: Page): Locator {
  return page
    .getByRole('button', { name: anyOf('Back') })
    .or(page.getByRole('button', { name: pattern('Back to {name}') }));
}

/** Waits for the three starts; Safari's advice to install first is passed. */
export async function startScreen(page: Page): Promise<void> {
  const starts = btn(page, 'Create a new vault');
  const advice = btn(page, 'Continue in this tab');
  await expect(starts.or(advice)).toBeVisible();
  if (await advice.isVisible()) await advice.click();
  await expect(starts).toBeVisible();
}

export async function readWords(page: Page): Promise<string[]> {
  await expect(tid(page, 'recovery-phrase')).toBeVisible();
  const words: string[] = [];
  for (let n = 1; n <= 24; n++) {
    words.push((await tid(page, `phrase-word-${String(n)}`).textContent()) ?? '');
  }
  return words;
}

/** Types the words the confirmation asks for, or `wrong` ones, and presses Confirm. */
export async function answerConfirmation(
  page: Page,
  words: readonly string[],
  wrong = false,
): Promise<void> {
  const fields = page.locator('[data-testid^="confirm-word-"]');
  await expect(fields).toHaveCount(3);
  for (const field of await fields.all()) {
    const n = Number((await field.getAttribute('data-testid'))?.replace('confirm-word-', ''));
    await field.fill(wrong ? 'abandon' : (words[n - 1] ?? ''));
  }
  await btn(page, 'Confirm').click();
}

export async function openVault(page: Page): Promise<void> {
  await expect(unlockedSign(page)).toBeVisible({ timeout: 60_000 });
  await btn(page, 'Open the vault').click();
  await expect(tid(page, 'ready')).toHaveCount(0);
}

export async function unlock(page: Page, password = PASSWORD_A): Promise<void> {
  await fillPassword(tid(page, 'unlock-password'), password);
  await btn(page, 'Unlock').click();
  await expect(unlockedSign(page)).toBeVisible({ timeout: 90_000 });
}

export async function lockApp(page: Page): Promise<void> {
  await page.getByRole('button', { name: anyOf('Lock now', 'Lock') }).click();
}

/** Opens a main destination of the sidebar: from Menu's drawer on a tablet, its tab on a phone. */
async function openMain(page: Page, name: 'Devices' | 'Settings'): Promise<void> {
  const entry = btn(page, name).first();
  const tablet = (await page.locator('[data-layout]').getAttribute('data-layout')) === 'tablet';
  if (tablet && !(await entry.isVisible())) await btn(page, 'Menu').click();
  await entry.click();
}

export async function openSettings(page: Page): Promise<void> {
  await openMain(page, 'Settings');
  await expect(page.getByRole('heading', { name: L('Settings'), level: 1 })).toBeVisible();
}

export async function openDevices(page: Page): Promise<void> {
  await openMain(page, 'Devices');
  await expect(tid(page, 'devices')).toBeVisible();
}

export type SettingsPageName =
  | 'appearance'
  | 'language'
  | 'locking'
  | 'password'
  | 'passkey'
  | 'recovery'
  | 'health'
  | 'copies'
  | 'backup'
  | 'merge'
  | 'import'
  | 'storage'
  | 'refound'
  | 'erase'
  | 'about';

export async function openSettingsPage(page: Page, name: SettingsPageName): Promise<void> {
  await openMain(page, 'Settings');
  await tid(page, `settings-${name}`).click();
}

/** From a page of Settings, back to the index and on to another page. */
export async function switchSettingsPage(page: Page, name: SettingsPageName): Promise<void> {
  await backButton(page).click();
  await tid(page, `settings-${name}`).click();
}

/** Back to the list from a detail, a page of Settings, Devices or Notices. */
export async function toList(page: Page): Promise<void> {
  const back = backButton(page);
  while (await back.isVisible()) await back.click();
  const items = page
    .getByRole('contentinfo')
    .getByRole('button', { name: L('Items'), exact: true });
  if (
    layout(page) === 'mobile' &&
    (await tid(page, 'wizard').isVisible()) &&
    !(await items.isVisible())
  ) {
    await btn(page, 'Cancel').click();
  }
  if ((await items.isVisible()) && (await items.getAttribute('aria-current')) === null) {
    await items.click();
  }
  if (await tid(page, 'devices').isVisible()) {
    const all = btn(page, 'All items');
    if (!(await all.isVisible())) await btn(page, 'Menu').click();
    await all.click();
    await expect(tid(page, 'devices')).toBeHidden();
  }
}

/** Opens the Notices screen from the status card, the tablet's pill or the phone's line. */
export async function openNotices(page: Page): Promise<void> {
  await tid(page, 'notices-open')
    .or(tid(page, 'status-pill'))
    .locator('visible=true')
    .first()
    .click();
  await expect(tid(page, 'notices')).toBeVisible();
}

/** Opens the advanced options of a wizard's first step, unless open already. */
export async function openAdvanced(scope: Scope): Promise<void> {
  const box = tid(scope, 'pairing-same-network');
  if (!(await box.isVisible())) await tid(scope, 'advanced-options').locator('summary').click();
  await expect(box).toBeVisible();
}

export async function checkSameNetwork(scope: Scope): Promise<void> {
  await openAdvanced(scope);
  await tid(scope, 'pairing-same-network').check();
}

/** Creates the vault with `password`, past "Vault ready"; returns the phrase. */
export async function createVault(page: Page, password: string): Promise<string[]> {
  await startScreen(page);
  await btn(page, 'Create a new vault').click();
  const words = await readWords(page);
  await btn(page, 'I wrote them down').click();
  await answerConfirmation(page, words);
  await expect(tid(page, 'new-password')).toBeVisible();
  await tid(page, 'new-password').fill(password);
  await tid(page, 'confirm-password').fill(password);
  await btn(page, 'Create vault').click();
  await openVault(page);
  return words;
}

/** Shows the folder pane: in the list's sheet on a phone, in Menu's drawer on a tablet. */
export async function showFolderPane(page: Page): Promise<void> {
  const where = layout(page);
  if (where === 'mobile') {
    await toList(page);
    if (!(await btn(page, 'All items').isVisible())) await tid(page, 'folder-pill').click();
  }
  if (where === 'tablet' && !(await btn(page, 'All items').isVisible())) {
    await btn(page, 'Menu').click();
  }
}

export async function openFolder(page: Page, name: string): Promise<void> {
  await showFolderPane(page);
  await page
    .getByRole('navigation', { name: L('Folders') })
    .getByRole('button', { name, exact: true })
    .click();
}

/** Opens the Trash, in the bottom navigation, Menu's drawer or the sidebar. */
export async function openTrash(page: Page): Promise<void> {
  if (layout(page) === 'mobile') await toList(page);
  const trash = btn(page, 'Trash').first();
  if (layout(page) === 'tablet' && !(await trash.isVisible())) await btn(page, 'Menu').click();
  await trash.click();
}

/** Opens an item from the list, which on a phone waits behind Back. */
export async function openItem(page: Page, title: string): Promise<void> {
  const row = page.getByRole('button', { name: new RegExp(escapeRegExp(title)) }).first();
  if (!(await row.isVisible())) await toList(page);
  await row.click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}
