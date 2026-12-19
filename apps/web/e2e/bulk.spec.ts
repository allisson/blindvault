import { type Page, expect, test } from '@playwright/test';

import { audit } from './axe';
import { createVault, toList } from './create';
import { lock } from './lock';

// Calibrating Argon2id targets about 1 s per derivation (D9), on every browser.
test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const TITLES = ['Alpha', 'Bravo', 'Charlie'] as const;

const WIDTHS = [
  ['mobile', 375],
  ['desktop', 1280],
] as const;

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

/** A row in selection mode: a checkbox named by the item's title (D347). */
function mark(page: Page, name: string) {
  return page.getByRole('checkbox', { name, exact: true });
}

function row(page: Page, name: string) {
  return page.getByTestId('row-title').filter({ hasText: name });
}

async function newItem(page: Page, title: string) {
  await toList(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function setUp(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  for (const title of TITLES) await newItem(page, title);
  await toList(page);
}

for (const [layout, width] of WIDTHS) {
  test(`moves, tags, trashes and restores marked items on ${layout} (D347)`, async ({ page }) => {
    await setUp(page, width);
    if (layout === 'mobile') await page.getByTestId('folder-pill').click();
    await button(page, 'New folder').click();
    await page.getByTestId('folder-name').fill('Work');
    await button(page, 'Create').click();
    if (layout === 'mobile') {
      await page.getByTestId('folder-pill').click();
      await button(page, 'All items').click();
    } else {
      await page
        .getByRole('navigation', { name: 'Folders' })
        .getByRole('button', { name: 'All items', exact: true })
        .click();
    }

    await page.getByTestId('select-mode').click();
    await mark(page, 'Alpha').click();
    await mark(page, 'Bravo').click();
    await expect(mark(page, 'Alpha')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 2');
    await button(page, 'Move to folder').click();
    await audit(page, `selection mode on ${layout}`);
    await page.getByTestId('bulk-move-target').selectOption({ label: 'Work' });
    await button(page, 'Move').click();
    await expect(page.getByTestId('toast')).toHaveText('Items moved: 2.');
    await expect(page.getByTestId('bulk-bar')).toBeHidden();
    await expect(page.getByTestId('select-mode')).toHaveAccessibleName('Select');

    await page.getByTestId('select-mode').click();
    await button(page, 'Select all').click();
    await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 3');
    await button(page, 'Add tag').click();
    await page.getByTestId('bulk-tag').fill('family');
    await button(page, 'Apply').click();
    await expect(page.getByTestId('toast')).toHaveText('Tag added to items: 3.');

    await page.getByTestId('select-mode').click();
    await mark(page, 'Charlie').click();
    await button(page, 'Remove tag').click();
    await expect(page.getByTestId('bulk-remove-tag')).toHaveValue('family');
    await button(page, 'Apply').click();
    await expect(page.getByTestId('toast')).toHaveText('Tag removed from items: 1.');

    await page.getByTestId('select-mode').click();
    await button(page, 'Select all').click();
    await button(page, 'Move to trash').click();
    await expect(page.getByTestId('toast')).toHaveText('Items moved to the trash: 3.');
    await expect(row(page, 'Alpha')).toBeHidden();

    if (layout === 'mobile') {
      await page.getByRole('contentinfo').getByRole('button', { name: 'Trash' }).click();
    } else {
      await page
        .getByRole('navigation', { name: 'Folders' })
        .getByRole('button', { name: 'Trash' })
        .click();
    }
    await page.getByTestId('select-mode').click();
    await expect(button(page, 'Move to folder')).toBeHidden();
    await button(page, 'Select all').click();
    await button(page, 'Restore from the trash').click();
    await expect(page.getByTestId('toast')).toHaveText('Items restored from the trash: 3.');
    await expect(row(page, 'Alpha')).toBeHidden();
  });
}

test('marks with the keyboard and the pointer, and clears the marks on search and lock (D347)', async ({
  page,
}) => {
  await setUp(page, 1280);

  await row(page, 'Alpha').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 1');
  await mark(page, 'Charlie').click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 3');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('bulk-bar')).toBeHidden();

  await button(page, 'Bravo').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 1');
  await expect(mark(page, 'Bravo')).toHaveAttribute('aria-checked', 'true');
  // Bravo stayed on screen: Space marked it instead of opening it.
  await expect(page.getByRole('heading', { name: 'Bravo' })).toBeHidden();
  await mark(page, 'Bravo').press('ControlOrMeta+a');
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 3');
  await mark(page, 'Bravo').press('Space');
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 2');

  // A search is another list: it starts with no marks.
  await page.getByTestId('search').fill('a');
  await expect(page.getByTestId('bulk-count')).toHaveText('Items marked: 0');
  await page.getByTestId('search').fill('');

  await lock(page);
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await button(page, 'Unlock').click();
  await expect(row(page, 'Alpha')).toBeVisible();
  await expect(page.getByTestId('bulk-bar')).toBeHidden();
  await expect(page.getByTestId('select-mode')).toHaveAccessibleName('Select');
});
