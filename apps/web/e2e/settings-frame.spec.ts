import { type Page, expect, test } from '@playwright/test';

import { backButton, createVault, openDevices } from './create';

// Settings beside the sidebar on tablet and desktop, a page in place of its index on every layout,
// a drill-down on a phone, and Devices, a main destination with the Pair and Re-admit cards (D252,
// D254, D316, D317).

test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('on desktop, the index fills the frame and a page takes its place (D317)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  await button(page, 'Settings').click();

  // All items and Trash in the sidebar, the index beside it.
  await expect(button(page, 'All items')).toBeVisible();
  await expect(button(page, 'Trash')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Risk zone', level: 2 })).toBeVisible();
  await expect(page.getByTestId('settings-devices')).toHaveCount(0);
  // Two columns, read in rows: Preferences beside Security, Data under Preferences.
  const box = async (name: string) => page.getByRole('heading', { name, level: 2 }).boundingBox();
  const [preferences, security, data] = await Promise.all([
    box('Preferences'),
    box('Security'),
    box('Data'),
  ]);
  expect(security?.y).toBe(preferences?.y);
  expect(security?.x).toBeGreaterThan(preferences?.x ?? 0);
  expect(data?.x).toBe(preferences?.x);

  // Devices is no page of Settings: it replaces it, with the sidebar beside it (D316).
  await openDevices(page);
  await expect(page.getByTestId('nav-devices')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('settings-appearance')).toHaveCount(0);

  // The only device: one card to pair another, and re-admission below the list (D316).
  await expect(
    page.getByRole('heading', { name: 'Your vault exists only on this device', level: 2 }),
  ).toBeVisible();
  await expect(page.getByTestId('invite-start')).toBeVisible();
  await expect(page.getByTestId('readmission-start')).toBeVisible();

  // Settings again: a page replaces the index, its Back names Settings, then Back leaves it.
  await button(page, 'Settings').click();
  await page.getByTestId('settings-language').click();
  await expect(page.getByRole('heading', { name: 'Language', level: 1 })).toBeFocused();
  await expect(page.getByTestId('settings-appearance')).toHaveCount(0);
  await button(page, 'Back to Settings').click();
  await expect(page.getByTestId('settings-appearance')).toBeVisible();
  // The index is a main destination: no Back over it, the sidebar leads elsewhere (D316, D318).
  await expect(backButton(page)).toHaveCount(0);
  await button(page, 'All items').click();
  await expect(button(page, 'Settings')).toBeVisible();
  await expect(page.getByTestId('settings-appearance')).toHaveCount(0);

  await button(page, 'Settings').click();
  await button(page, 'Trash').click();
  await expect(page.getByTestId('settings-appearance')).toHaveCount(0);
});

test('on a phone, a page replaces the index (D252)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await createVault(page, PASSWORD);
  await button(page, 'Settings').click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await page.getByTestId('settings-appearance').click();
  await expect(page.getByRole('heading', { name: 'Appearance', level: 1 })).toBeVisible();
  await expect(page.getByTestId('settings-language')).toHaveCount(0);
  // Devices is a tab of its own, not a page (D316).
  await backButton(page).click();
  await expect(page.getByTestId('settings-devices')).toHaveCount(0);
  await openDevices(page);
  await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
  await expect(page.getByTestId('settings-appearance')).toHaveCount(0);
});
