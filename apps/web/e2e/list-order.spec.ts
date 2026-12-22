import { type Page, expect, test } from '@playwright/test';

import { audit } from './axe';
import { createVault, toList } from './create';
import { lock } from './lock';

// The order of the lists (overview §13.1, D361): by name or by last change, kept across a reload.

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

async function newItem(page: Page, title: string) {
  await toList(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

for (const [layout, width] of [
  ['mobile', 375],
  ['tablet', 800],
  ['desktop', 1280],
] as const) {
  test(`sorts by last change and keeps the choice on ${layout}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await createVault(page, PASSWORD);
    await newItem(page, 'Charlie');
    await toList(page);
    const sort = page.getByTestId('sort-pill');
    // One item has no order to choose.
    await expect(sort).toHaveCount(0);
    await newItem(page, 'Alpha');
    await newItem(page, 'Bravo');
    await toList(page);
    await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    const letter = page.getByText('A', { exact: true });
    const letters = await letter.count();
    await expect(sort).toHaveAccessibleName('Sort items: Name');

    // By keyboard: the arrows choose, and the choices stay open until Esc.
    await sort.focus();
    await page.keyboard.press('Enter');
    const byName = page.getByRole('radio', { name: 'Name', exact: true });
    const byChange = page.getByRole('radio', { name: 'Last change', exact: true });
    await expect(byName).toBeChecked();
    await audit(page, `the order's choices on ${layout}`);
    await byName.focus();
    await page.keyboard.press('ArrowDown');
    await expect(byChange).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(byChange).toBeHidden();
    await expect(sort).toBeFocused();
    await expect(sort).toHaveAccessibleName('Sort items: Last change');
    await expect.poll(() => titles(page)).toEqual(['Bravo', 'Alpha', 'Charlie']);
    // A phone's letter headings go with the order by name.
    if (layout === 'mobile') expect(await letter.count()).toBe(letters - 1);

    // A favorite stays first, whatever changed since.
    await button(page, 'Charlie').click();
    await button(page, 'Favorite').click();
    await expect(button(page, 'Favorite')).toHaveAttribute('aria-pressed', 'true');
    await toList(page);
    await button(page, 'Alpha').click();
    await button(page, 'Edit').click();
    await page.getByTestId('item-tags').fill('work');
    await button(page, 'Save').click();
    await toList(page);
    await expect.poll(() => titles(page)).toEqual(['Charlie', 'Alpha', 'Bravo']);
    await audit(page, `the list by last change on ${layout}`);

    // The results follow the choice, with no section of favorites.
    await page.getByTestId('search').fill('a');
    await expect.poll(() => titles(page)).toEqual(['Alpha', 'Charlie', 'Bravo']);
    await page.getByTestId('search').fill('');

    await lock(page);
    await page.reload();
    await page.getByTestId('unlock-password').fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect
      .poll(() => titles(page), { timeout: 30_000 })
      .toEqual(['Charlie', 'Alpha', 'Bravo']);

    await sort.click();
    await byName.click();
    if (layout === 'mobile') await button(page, 'Close').click();
    else await page.keyboard.press('Escape');
    await expect(byName).toBeHidden();
    await expect.poll(() => titles(page)).toEqual(['Charlie', 'Alpha', 'Bravo']);
    await page.getByTestId('search').fill('a');
    await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);
  });
}

for (const language of ['en', 'pt-BR'] as const) {
  test(`a phone fits every pill of the list, in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/');
    await createVault(page, PASSWORD);
    await newItem(page, 'Alpha');
    await toList(page);
    await button(page, 'New item').click();
    await button(page, 'Secure note').click();
    await page.getByTestId('item-title').fill('Bravo');
    await button(page, 'Save').click();
    await toList(page);
    await page.evaluate((l) => {
      localStorage.setItem('blindvault.language', l);
    }, language);
    await page.reload();
    await page.getByTestId('unlock-password').fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('type-pill')).toBeVisible({ timeout: 30_000 });
    for (const id of ['favorites-pill', 'folder-pill', 'type-pill']) {
      const text = page.getByTestId(id).locator('.truncate');
      expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), id).toBe(true);
    }
    const sort = await page.getByTestId('sort-pill').boundingBox();
    expect((sort?.x ?? 360) + (sort?.width ?? 360)).toBeLessThanOrEqual(360 - 16);
  });
}

test('sorts a folder, and leaves the trash by name', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('blindvault.list-order', 'changed');
  });
  await page.reload();
  await createVault(page, PASSWORD);
  const nav = page.getByRole('navigation', { name: 'Folders' });
  await nav.getByRole('button', { name: 'New folder' }).click();
  await page.getByTestId('folder-name').fill('Home');
  await page.keyboard.press('Enter');
  await nav.getByRole('button', { name: 'Home' }).click();
  await newItem(page, 'Alpha');
  await newItem(page, 'Bravo');
  await expect.poll(() => titles(page)).toEqual(['Bravo', 'Alpha']);
  for (const title of ['Alpha', 'Bravo']) {
    await button(page, title).click();
    await button(page, 'More actions').click();
    await button(page, 'Move to trash').click();
    await expect(button(page, title)).toHaveCount(0);
  }
  await nav.getByRole('button', { name: 'Trash' }).click();
  await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo']);
  await expect(page.getByTestId('sort-pill')).toHaveCount(0);
});
