import { type Page, expect, test } from '@playwright/test';

import { createVault, toList } from './create';

// Calibrating Argon2id targets about 1 s per derivation (D9), on every browser.
test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

const WIDTHS = [
  ['mobile', 375],
  ['tablet', 800],
  ['desktop', 1280],
] as const;

type Layout = (typeof WIDTHS)[number][0];

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

/** A subfolder in the list: its ▸ is hidden from screen readers, the list is named Folders. */
/** An action of the folder shown, in its overflow menu (D315). */
async function folderAction(page: Page, name: string) {
  await button(page, 'Folder actions').click();
  await button(page, name).first().click();
}

/** A folder of the pane, not the pill that names the folder shown (D254, D316). */
function folder(page: Page, name: string) {
  return page
    .getByRole('navigation', { name: 'Folders' })
    .getByRole('button', { name, exact: true });
}

function subfolder(page: Page, name: string) {
  return page.getByRole('list', { name: 'Folders' }).getByRole('button', { name, exact: true });
}

/** Shows the folder pane: in the list's sheet on mobile (D254), in Menu's drawer on tablet (D316). */
async function folders(page: Page, layout: Layout) {
  if (layout === 'mobile') {
    await toList(page);
    if (!(await button(page, 'All items').isVisible()))
      await page.getByTestId('folder-pill').click();
  }
  if (layout === 'tablet' && !(await button(page, 'All items').isVisible())) {
    await button(page, 'Menu').click();
  }
}

async function newFolder(page: Page, name: string) {
  await button(page, 'New folder').click();
  await page.getByTestId('folder-name').fill(name);
  await button(page, 'Create').click();
}

for (const [layout, width] of WIDTHS) {
  test(`creates, renames, moves, trashes and restores folders on ${layout}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await createVault(page, PASSWORD);
    // The list is the first pane; on a phone its heading is in the header (D365).
    const list = page.getByTestId('panes').getByRole('region').first();

    await folders(page, layout);
    await newFolder(page, 'Work');
    await expect(page.getByRole('heading', { name: 'Work', level: 2 })).toBeVisible();
    await expect(page.getByText('This folder is empty.')).toBeVisible();

    // The actions' menu stays inside the viewport, whatever the width of the list (D318).
    await button(page, 'Folder actions').click();
    const menu = page.locator('[popover]:popover-open');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) throw new Error('the menu and the viewport have a size');
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press('Escape');

    // A subfolder, then an item created while Work is shown lands in Work.
    await folderAction(page, 'New subfolder');
    await page.getByTestId('folder-name').fill('Clients');
    await button(page, 'Create').click();
    await expect(page.getByRole('heading', { name: 'Clients', level: 2 })).toBeVisible();
    await folders(page, layout);
    await folder(page, 'Work').click();
    await expect(subfolder(page, 'Clients')).toBeVisible();
    await button(page, 'New item').click();
    await button(page, 'Secure note').click();
    await expect(page.getByTestId('item-folder')).toHaveValue(/.+/);
    await page.getByTestId('item-title').fill('Contract');
    await button(page, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Contract', level: 1 })).toBeVisible();

    // Rename; the folder cannot move into its own subtree (D171).
    await folders(page, layout);
    await folder(page, 'Work').click();
    await folderAction(page, 'Rename');
    await page.getByTestId('folder-name').fill('  Office ');
    await button(page, 'Rename').last().click();
    await expect(page.getByRole('heading', { name: 'Office', level: 2 })).toBeVisible();
    await folderAction(page, 'Move');
    await expect(page.getByTestId('move-target').locator('option')).toHaveText([
      'No folder (vault root)',
    ]);
    await folderAction(page, 'Move');
    await expect(page.getByTestId('move-target')).toHaveCount(0);

    // Move Clients to the root, then the item into Clients.
    await subfolder(page, 'Clients').click();
    await folderAction(page, 'Move');
    await page.getByTestId('move-target').selectOption({ label: 'No folder (vault root)' });
    await button(page, 'Move').last().click();
    await folders(page, layout);
    await folder(page, 'Office').click();
    await expect(subfolder(page, 'Clients')).toHaveCount(0);
    await button(page, 'Contract').click();
    await button(page, 'Edit').click();
    await page.getByTestId('item-folder').selectOption({ label: 'Clients' });
    await button(page, 'Save').click();
    await expect(page.getByRole('article').getByText('Clients', { exact: true })).toBeVisible();

    // Trash Clients with its item; both come back with the folder.
    await folders(page, layout);
    await folder(page, 'Clients').click();
    await expect(list.getByRole('button', { name: 'Contract', exact: true })).toBeVisible();
    await button(page, 'Folder actions').click();
    // The menu says what trashing a folder takes with it, as the button's description.
    await expect(button(page, 'Move to trash')).toHaveAccessibleDescription(
      'Moving a folder to the trash also moves its subfolders and their items.',
    );
    await button(page, 'Move to trash').click();
    await expect(page.getByRole('heading', { name: 'Clients', level: 2 })).toHaveCount(0);
    await folders(page, layout);
    await expect(folder(page, 'Clients')).toHaveCount(0);
    await button(page, 'All items').click();
    await expect(page.getByRole('heading', { name: 'First steps' })).toBeVisible();
    // On mobile, the Trash is in the bottom navigation (D245).
    if (layout !== 'mobile') await folders(page, layout);
    await button(page, 'Trash').click();
    // A trashed folder's row: its name, "Folder" under it and Restore (D316).
    await expect(list.getByText('Clients', { exact: true })).toBeVisible();
    await expect(list.getByText('Folder', { exact: true })).toBeVisible();
    await expect(button(page, 'Contract')).toBeVisible();
    await expect(button(page, 'Restore Clients from the trash')).toHaveAttribute(
      'title',
      'Restoring a folder from the trash brings back what was trashed with it.',
    );
    await button(page, 'Restore Clients from the trash').click();
    await expect(page.getByText('The trash is empty.')).toBeVisible();
    await folders(page, layout);
    await folder(page, 'Clients').click();
    await expect(button(page, 'Contract')).toBeVisible();
  });
}
