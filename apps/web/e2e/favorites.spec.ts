import { type Locator, type Page, expect, test } from '@playwright/test';

import { audit } from './axe';
import { createVault, toList } from './create';

// Favorites (overview §13.1, record-content.md §3, D361): the star on the detail, the section and
// the filter of All items, and the tag never shown as one.

// Calibrating Argon2id targets about 1 s per derivation (D9), on every browser.
test.setTimeout(120_000);

// Settled at once, so axe never reads a toast half faded in.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function titles(page: Page) {
  return page.getByTestId('row-title').allTextContents();
}

async function newItem(page: Page, title: string, tags = '') {
  await toList(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await page.getByTestId('item-tags').fill(tags);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

for (const [layout, width] of [
  ['mobile', 375],
  ['tablet', 800],
  ['desktop', 1280],
] as const) {
  test(`marks, lists, filters and unmarks a favorite on ${layout}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await createVault(page, PASSWORD);
    await newItem(page, 'Alpha');
    if (layout === 'mobile') {
      // With no favorite, a phone's filter says how to mark one.
      await toList(page);
      await page.getByTestId('favorites-pill').click();
      await expect(page.getByText('No favorites yet')).toBeVisible();
      await audit(page, 'no favorites');
      await button(page, 'Show all items').click();
    }
    await newItem(page, 'Bravo', 'work');

    const star = button(page, 'Favorite');
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    // By keyboard: a click gives a button no focus in Safari.
    await star.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast')).toHaveText('Added to favorites.');
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(star).toBeFocused();
    await expect(page.getByRole('main').getByText('★')).toHaveCount(0);
    await audit(page, `a favorite's detail on ${layout}`);

    // The editor hides the mark and keeps it.
    await button(page, 'Edit').click();
    await expect(page.getByTestId('item-tags')).toHaveValue('work');
    await page.getByTestId('item-tags').fill('home');
    await button(page, 'Save').click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');

    await toList(page);
    expect(await titles(page)).toEqual(['Bravo', 'Alpha']);
    await expect(button(page, 'Bravo')).toHaveAccessibleDescription(/^Favorite/);
    await audit(page, `the list with a favorite on ${layout}`);

    const filter =
      layout === 'desktop' ? button(page, 'Favorites 1') : page.getByTestId('favorites-pill');
    await filter.click();
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    expect(await titles(page)).toEqual(['Bravo']);

    // The mark is no tag to remove in bulk.
    await page.getByTestId('select-mode').click();
    await page.getByRole('checkbox', { name: 'Bravo', exact: true }).click();
    await button(page, 'Remove tag').click();
    await expect(page.getByTestId('bulk-remove-tag').locator('option')).toHaveText(['home']);
    await button(page, 'Done').click();

    await button(page, 'Bravo').click();
    await star.click();
    await expect(page.getByTestId('toast')).toHaveText('Removed from favorites.');
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await toList(page);
    if (layout === 'mobile') await button(page, 'Show all items').click();
    expect(await titles(page)).toEqual(['Alpha', 'Bravo']);
  });
}

test('refuses the mark on an item with 32 tags, and shows none in the trash', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  await newItem(page, 'Full', Array.from({ length: 32 }, (_, i) => `t${String(i)}`).join(','));
  await button(page, 'Favorite').click();
  await expect(page.getByRole('alert')).toHaveText(
    'This item already has 32 tags. Remove one to add it to the favorites.',
  );
  // Under the star it answers, above the rest of the item.
  const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? NaN;
  expect(await top(page.getByRole('alert'))).toBeLessThan(await top(button(page, 'History')));
  await expect(button(page, 'Favorite')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'More actions').click();
  await button(page, 'Move to trash').click();
  await page
    .getByRole('navigation', { name: 'Folders' })
    .getByRole('button', { name: 'Trash' })
    .click();
  await button(page, 'Full').click();
  await expect(button(page, 'Restore from the trash')).toBeVisible();
  await expect(button(page, 'Favorite')).toHaveCount(0);
});
