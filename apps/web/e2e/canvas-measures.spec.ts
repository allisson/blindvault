// The app's shared components against the canvas's own CSS (D369): the measures are read from the
// frozen artboard, so a component that drifts from it fails here and not in a side-by-side look.

import { readFileSync } from 'node:fs';

import { type Browser, type Locator, type Page, expect, test } from '@playwright/test';

import { createVault, openDevices, openSettings, toList } from './create';

const ARTBOARD = readFileSync(
  new URL('../../../docs/prototypes/phase-13/sources/Lista.dc.html', import.meta.url),
  'utf8',
);
const CSS = /<style>[\s\S]*?<\/style>/.exec(ARTBOARD)?.[0] ?? '';

const TEXT = ['font-size', 'font-weight'] as const;
const BUTTON = [...TEXT, 'height', 'padding-left', 'border-top-left-radius'] as const;

const measure = (at: Locator, properties: readonly string[]) =>
  at.evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, properties);

/** A canvas component by its classes, drawn alone with the canvas's CSS. */
async function canvas(browser: Browser): Promise<(classes: string) => Locator> {
  const page = await browser.newPage();
  const drawn = ['btn', 'btn p', 'btn sm', 'btn sm p', 'chip', 'nav', 'card', 'tile', 'inp', 'h1'];
  await page.setContent(
    `${CSS}<div class="bv acc-blue">${drawn.map((c) => `<div class="${c}">x</div>`).join('')}</div>`,
  );
  return (classes) => page.locator(`[class="${classes}"]`);
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** An icon alone sits at the middle of its button, whatever its size. */
async function centered(at: Locator): Promise<void> {
  const [outer, icon] = [await at.boundingBox(), await at.locator('svg').boundingBox()];
  if (!outer || !icon) throw new Error('the button or its icon has no box');
  expect(Math.abs(icon.x + icon.width / 2 - outer.x - outer.width / 2)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(icon.y + icon.height / 2 - outer.y - outer.height / 2)).toBeLessThanOrEqual(0.5);
}

test('the shared components have the measures of the canvas on a computer', async ({
  browser,
  page,
}) => {
  expect(CSS).not.toBe('');
  const drawn = await canvas(browser);
  const same = async (at: Locator, classes: string, properties: readonly string[]) => {
    expect(await measure(at, properties), classes).toEqual(
      await measure(drawn(classes), properties),
    );
  };
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.goto('/');
  await createVault(page, 'quartz-lantern-velvet-harbor-9214');
  await toList(page);

  await same(button(page, 'Lock now'), 'btn sm', [...BUTTON, 'border-top-color', 'color']);
  await same(page.getByTestId('nav-settings'), 'nav', [...BUTTON, 'color']);
  await same(page.getByTestId('lock-state'), 'chip', [...TEXT, 'height', 'padding-left']);
  expect((await page.getByRole('complementary').boundingBox())?.width).toBe(248);

  // The list and the item (D369). An avatar is a tile, an item's name the row's 15 px of 600.
  for (const title of ['Harbor', 'Lantern Mail']) {
    await button(page, 'New item').click();
    await button(page, 'Login').click();
    await page.getByTestId('item-title').fill(title);
    await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Granite');
    await button(page, 'Save').click();
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  }
  const list = page.getByRole('region', { name: 'All items' });
  // The column's 372 px, less its line.
  expect((await list.boundingBox())?.width).toBe(371);
  const rows = list.getByRole('listitem');
  expect((await rows.first().boundingBox())?.height).toBe(58);
  const TILE = [...TEXT, 'width', 'height', 'border-top-left-radius'];
  await same(rows.first().locator('[aria-hidden="true"]').first(), 'tile', TILE);
  // Copy on the open item's row; on another, under the pointer or the focus.
  const copy = (name: string) => button(page, `Copy password: ${name}`);
  await page.mouse.move(1000, 700);
  await expect(copy('Lantern Mail')).toHaveCSS('opacity', '1');
  await expect(copy('Harbor')).toHaveCSS('opacity', '0');
  // Unseen, it takes no room from the title.
  await expect(copy('Harbor')).toHaveCSS('position', 'absolute');
  await button(page, 'Harbor').hover();
  await expect(copy('Harbor')).toHaveCSS('opacity', '1');
  await page.mouse.move(1000, 700);
  await expect(copy('Harbor')).toHaveCSS('opacity', '0');
  await button(page, 'Harbor').focus();
  await expect(copy('Harbor')).toHaveCSS('opacity', '1');

  await openSettings(page);
  await same(page.getByRole('heading', { name: 'Settings', exact: true }), 'h1', TEXT);

  await openDevices(page);
  await same(page.getByTestId('invite-start'), 'btn p', BUTTON);
});

test('a phone keeps the 44 px buttons and the 18 px margins of the canvas', async ({
  browser,
  page,
}) => {
  const drawn = await canvas(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await createVault(page, 'quartz-lantern-velvet-harbor-9214');
  await toList(page);
  const lock = button(page, 'Lock');
  expect(await measure(lock, BUTTON)).toEqual(await measure(drawn('btn'), BUTTON));
  expect((await page.getByRole('heading', { name: 'Items', exact: true }).boundingBox())?.x).toBe(
    18,
  );
  await centered(button(page, 'New item'));
});

test("a tablet's header is as tall as the canvas's", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 940 });
  await page.goto('/');
  await createVault(page, 'quartz-lantern-velvet-harbor-9214');
  await toList(page);
  // 14 px over and under a 44 px button, and the line.
  expect((await page.getByRole('banner').boundingBox())?.height).toBe(73);
  await centered(page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true }));
});
