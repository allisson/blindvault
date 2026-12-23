// The layouts (overview §13.1, D15, D197): the panes each width shows, state kept across both
// breakpoints, the tablet drawer, the system's back, the keyboard shortcuts and the touch targets.
// The checks are structural, not pixel screenshots, whose baselines change with each OS and browser.

import { type Locator, type Page, expect, test } from '@playwright/test';

import {
  backButton,
  confirmPhrase,
  createVault,
  everydayLogins,
  openAdvanced,
  openDevices,
  openNotices,
  openSettings,
  openSettingsPage,
  readPhrase,
  startScreen,
  toList,
  unlockedSign,
} from './create';
import { expirePairing } from './expired';
import { list as openList, nostrRelay, pair, turnOn } from './relay';
import { PAIRING_URL } from '../playwright.config';

// Playwright keeps a context opened by hand until its browser exits, so memory grows test by test.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((c) => c.close())));

// Creating a vault calibrates Argon2id at about 1 s (D9).
test.setTimeout(120_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const TITLE = 'Harbor Credit Union';
const SECRET = 'Tulip-Orbit-5528-Granite';
// The dots, then the text a screen reader hears instead of them.
const MASK = '••••••••Hidden';
const WIDTHS = [
  ['mobile', 390],
  ['tablet', 800],
  ['desktop', 1280],
] as const;
const LAYOUT = Object.fromEntries(WIDTHS.map(([layout, width]) => [width, layout]));

async function create(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/');
  await createVault(page, PASSWORD);
}

async function resize(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', LAYOUT[width] ?? '');
  // A resize never locks (D15).
  await expect(unlockedSign(page)).toBeVisible();
}

/** Saves a login and leaves its view open. */
async function newLogin(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New item', exact: true }).click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.getByTestId('item-title').fill(TITLE);
  await page.getByTestId('input-Password').fill(SECRET);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
}

async function noOverflow(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `horizontal overflow on ${where}`).toBeLessThanOrEqual(0);
}

const folders = (page: Page) => page.getByRole('navigation', { name: 'Folders' });

for (const [layout, width] of WIDTHS) {
  test(`shows the ${layout} panes, the lock state and masked secrets, without overflow (D15, D197)`, async ({
    page,
  }) => {
    await create(page, width);
    await noOverflow(page, 'the vault');
    await newLogin(page);
    const secret = page.getByTestId('secret-Password');
    await expect(secret).toHaveText(MASK);
    await expect(page.getByText(SECRET)).toHaveCount(0);
    await expect(unlockedSign(page)).toBeVisible();
    await noOverflow(page, 'an item');

    const search = page.getByTestId('search');
    const heading = page.getByRole('heading', { name: TITLE });
    if (layout === 'desktop') {
      await expect(folders(page)).toBeVisible();
      await expect(search).toBeVisible();
      await expect(heading).toBeVisible();
    } else if (layout === 'tablet') {
      // The folder tree waits in Menu's drawer (D316).
      await expect(folders(page)).toBeHidden();
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
      await expect(search).toBeVisible();
      await expect(heading).toBeVisible();
    } else {
      // The detail alone, then back to the list, its folders in the sheet of its pill (D254).
      await expect(folders(page)).toBeHidden();
      await expect(search).toBeHidden();
      await backButton(page).click();
      await expect(heading).toBeHidden();
      await expect(folders(page)).toBeHidden();
      await expect(search).toBeVisible();
      await page.getByTestId('folder-pill').click();
      await expect(folders(page)).toBeVisible();
      await noOverflow(page, 'the folder sheet');
      await page.keyboard.press('Escape');
      await expect(folders(page)).toBeHidden();
      await page.getByRole('button', { name: TITLE, exact: true }).click();
    }

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByTestId('input-Password')).toHaveAttribute('type', 'password');
    await noOverflow(page, 'the editor');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Mobile has Settings in its bottom navigation, below the lists; a tablet, in Menu's drawer.
    if (layout === 'mobile') await backButton(page).click();
    await openSettings(page);
    await expect(unlockedSign(page)).toBeVisible();
    await noOverflow(page, 'Settings');
    // The densest pages (D252), and Devices, a main destination of its own (D316).
    for (const row of ['copies', 'backup', 'storage'] as const) {
      await page.getByTestId(`settings-${row}`).click();
      await noOverflow(page, `Settings, ${row}`);
      await backButton(page).click();
    }
    await openDevices(page);
    await expect(unlockedSign(page)).toBeVisible();
    await noOverflow(page, 'Devices');
  });
}

test("keeps a folder's name whole over the tablet's narrow list (D364)", async ({ page }) => {
  await create(page, 800);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByTestId('folder-name').fill('Work');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const heading = page.getByRole('heading', { name: 'Work', level: 2 });
  await expect(heading).toBeVisible();
  // The select button shows once the folder has an item.
  await newLogin(page);
  await expect(page.getByTestId('select-mode')).toBeVisible();
  expect(await heading.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test('keeps the Settings rows on a phone screen with the system text enlarged (D317)', async ({
  page,
}) => {
  // The A54's width, its text at the system's 115%, which the Android WebView applies; a row's
  // value used to widen its group past the screen, inside a box that clips, so the page's
  // scrollWidth did not show it.
  // In Portuguese, whose values are the longest.
  await create(page, 411);
  await page.evaluate(() => {
    localStorage.setItem('blindvault.language', 'pt-BR');
  });
  await page.reload();
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Desbloquear', exact: true }).click();
  await expect(unlockedSign(page)).toBeVisible();
  await page.getByRole('button', { name: 'Configurações', exact: true }).first().click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '115%';
  });
  const past = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="settings-"]')]
      .filter((row) => row.getBoundingClientRect().right > document.documentElement.clientWidth)
      .map((row) => row.getAttribute('data-testid')),
  );
  expect(past).toEqual([]);
});

/** Reloads the unlocked vault in Portuguese, the longest of the two catalogs. */
async function inPortuguese(page: Page): Promise<void> {
  await page.evaluate(() => {
    localStorage.setItem('blindvault.language', 'pt-BR');
  });
  await page.reload();
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Desbloquear', exact: true }).click();
  await expect(unlockedSign(page)).toBeVisible();
}

test('shows the phone bottom bar labels whole at 375 px in Portuguese (D318)', async ({ page }) => {
  await create(page, 375);
  await inPortuguese(page);
  const labels = page.getByRole('contentinfo').locator('button > span');
  await expect(labels).toHaveText(['Itens', 'Lixeira', 'Aparelhos', 'Configurações']);
  const clipped = await labels.evaluateAll((spans) =>
    spans.filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent),
  );
  expect(clipped).toEqual([]);
});

/**
 * The A54 (D320): its text at the system's 115 %, which the Android WebView applies, on a page
 * already at its 384 px.
 */
async function a54Text(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '115%';
  });
}

test('shows the phone bottom bar labels whole on the A54, its text at 115 %, in Portuguese (D320)', async ({
  page,
}) => {
  await create(page, 384);
  await inPortuguese(page);
  await a54Text(page);
  const labels = page.getByRole('contentinfo').locator('button > span');
  await expect(labels).toHaveText(['Itens', 'Lixeira', 'Aparelhos', 'Configurações']);
  const clipped = await labels.evaluateAll((spans) =>
    spans.filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent),
  );
  expect(clipped).toEqual([]);
  // Whole, and clear of the screen's edges and of each other (D367).
  const gaps = await labels.evaluateAll((spans) => {
    const boxes = spans.map((s) => s.getBoundingClientRect());
    const ends = [0, ...boxes.map((b) => b.right)];
    const starts = [...boxes.map((b) => b.left), document.documentElement.clientWidth];
    return starts.map((start, n) => start - (ends[n] ?? 0));
  });
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
});

test('centers a field’s buttons over its label and value, and gives a phone’s toast its whole width (D368)', async ({
  page,
}) => {
  await create(page, 384);
  await page.getByRole('button', { name: 'New item', exact: true }).first().click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.getByTestId('item-title').fill('Harbor');
  await page.getByTestId('input-Username').fill('ana.lima');
  await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Granite');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // Polled: it enters at 98 % of its size.
  await expect
    .poll(async () => (await page.getByTestId('toast').boundingBox())?.width)
    .toBe(384 - 36);
  for (const name of ['Username', 'Password']) {
    const copy = page.getByRole('button', { name: `Copy: ${name}`, exact: true });
    await expect(copy).toHaveText('Copy');
    const off = await copy.evaluate((button) => {
      const row = button.closest('dl > div')?.getBoundingClientRect();
      const own = button.getBoundingClientRect();
      return row ? Math.abs(row.top + row.height / 2 - (own.top + own.height / 2)) : Infinity;
    });
    expect(off).toBeLessThanOrEqual(1);
  }
});

test('keeps About’s verification command inside its card on the A54 (D320)', async ({ page }) => {
  await create(page, 384);
  await a54Text(page);
  await openSettingsPage(page, 'about');
  const past = await page
    .getByText('shasum -a 256 -c asset-manifest.txt', { exact: true })
    .evaluate((code) => {
      const card = code.closest('div');
      if (!card) return Infinity;
      const inner =
        card.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(card).paddingRight);
      return code.getBoundingClientRect().right - inner;
    });
  expect(past).toBeLessThanOrEqual(0);
});

test('keeps each range of Locking inside its card on the A54, in Portuguese (D365)', async ({
  page,
}) => {
  await create(page, 384);
  await inPortuguese(page);
  await a54Text(page);
  await page.getByRole('button', { name: 'Configurações', exact: true }).first().click();
  await page.getByTestId('settings-locking').click();
  const hints = page.getByText(/^de \d+ a \d+$/);
  await expect(hints).toHaveCount(3);
  // The row is as wide as the card's content.
  const past = await hints.evaluateAll((spans) =>
    spans.map((span) => {
      const row = span.closest('div');
      return row
        ? span.getBoundingClientRect().right - row.getBoundingClientRect().right
        : Infinity;
    }),
  );
  for (const px of past) expect(px).toBeLessThanOrEqual(0.5);
});

test('keeps a masked secret on one line beside Show and Copy on the A54, in Portuguese (D320)', async ({
  page,
}) => {
  await create(page, 384);
  await newLogin(page);
  await inPortuguese(page);
  await a54Text(page);
  await page.getByText(TITLE, { exact: true }).first().click();
  const mask = page.getByTestId('secret-Senha').locator('span[aria-hidden="true"]');
  await expect(mask).toHaveText('••••••••');
  expect(await mask.evaluate((span) => span.getClientRects().length)).toBe(1);
});

test('keeps a creation step’s fields clear of its actions when the keyboard shortens the A54’s screen (D320)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 384, height: 750 });
  await page.goto('/');
  const words = await readPhrase(page);
  await page.getByRole('button', { name: 'I wrote them down', exact: true }).click();
  // The keyboard leaves the WebView 440 px of the A54's 750.
  await page.setViewportSize({ width: 384, height: 440 });
  await a54Text(page);
  // Brought into view as focusing it does, at the nearest edge, where actions at the foot would
  // lie over it; WebKit scrolls on focus only later.
  const hidden = (field: Locator) =>
    field.evaluate((el) => {
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(hit && el.contains(hit));
    });
  const fields = page.locator('[data-testid^="confirm-word-"]');
  await expect(fields).toHaveCount(3);
  for (const field of await fields.all()) {
    await field.focus();
    expect(await hidden(field), 'a word field under the actions').toBe(false);
    const n = Number((await field.getAttribute('data-testid'))?.replace('confirm-word-', ''));
    await field.fill(words[n - 1] ?? '');
  }
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  for (const id of ['new-password', 'confirm-password']) {
    const field = page.getByTestId(id);
    await field.focus();
    expect(await hidden(field), `${id} under the actions`).toBe(false);
  }
});

test('never breaks a Recovery Phrase word, the longest of the list included, down to 320 px (D237, D318)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await readPhrase(page);
  for (const width of [320, 344, 375, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    // Eight letters, the longest word of the BIP39 list.
    const broken = await page.evaluate(() => {
      const words = Array.from(document.querySelectorAll('[data-testid^="phrase-word-"]'));
      for (const word of words) word.textContent = 'kangaroo';
      return words.filter((word) => {
        const { height } = word.getBoundingClientRect();
        return height > parseFloat(getComputedStyle(word).lineHeight) + 1;
      }).length;
    });
    expect(broken, `words on more than one line at ${String(width)} px`).toBe(0);
    await noOverflow(page, `the phrase at ${String(width)} px`);
  }
});

/**
 * How far a wizard's action bar is from the foot of what scrolls, and whether it takes the page's
 * ground (D316).
 */
function wizardBar(page: Page): Promise<{ gap: number; ground: boolean }> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-wizard-bar]');
    if (!bar) throw new Error('no wizard action bar');
    const scroller = document.querySelector('[data-testid="scroller"]');
    const foot = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
    return {
      gap: Math.round(foot - bar.getBoundingClientRect().bottom),
      ground:
        getComputedStyle(bar).backgroundColor === getComputedStyle(document.body).backgroundColor,
    };
  });
}

test('puts a wizard step main action at the foot of a phone screen, on the page ground, short step or long (D316, D318)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  // A start screen's card: the local password step is short; the version line stays under it.
  await confirmPhrase(page);
  const start = await wizardBar(page);
  expect(start.gap, 'the create step 3 bar, from the foot of the page').toBeLessThanOrEqual(80);
  expect(start.ground, 'the create step 3 bar takes the page ground').toBe(true);
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create vault', exact: true }).click();
  await expect(unlockedSign(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Open the vault', exact: true }).click();

  // Devices: the first step of a pairing, the bottom bar of tabs giving the foot to the action.
  await openDevices(page);
  const tabs = page.getByRole('contentinfo');
  await expect(tabs).toBeVisible();
  await page.getByTestId('invite-start').click();
  await expect(page.getByTestId('wizard')).toBeVisible();
  await expect(tabs).toBeHidden();
  const pairing = await wizardBar(page);
  expect(pairing.gap, 'the pairing bar, from the foot of the screen').toBeLessThanOrEqual(24);
  expect(pairing.ground, 'the pairing bar takes the page ground').toBe(true);
  // Cancel stays in the header; the tabs come back with the list of devices.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(tabs).toBeVisible();

  // A step of Settings, with no tabs of its own.
  await openSettings(page);
  await page.getByTestId('settings-merge').click();
  await expect(page.getByTestId('wizard')).toBeVisible();
  const merge = await wizardBar(page);
  expect(merge.gap, 'the merge bar, from the foot of the screen').toBeLessThanOrEqual(24);
});

test("gives a wizard's action inside a card the card's ground on a phone (D366)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  await startScreen(page);
  await page.getByRole('button', { name: 'Pair with an existing device', exact: true }).click();
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByTestId('pairing-paste')).toBeVisible({ timeout: 30_000 });
  const [bar, card] = await page.locator('[data-wizard-bar]').evaluate((element) => {
    const ground = (e: Element | null) => (e ? getComputedStyle(e).backgroundColor : 'none');
    return [ground(element), ground(element.closest('[data-card]'))];
  });
  expect(bar).toBe(card);
});

test('lines up the sidebar’s folders with All items, a subfolder under its own, and names Back over a page of Devices (D366)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await confirmPhrase(page);
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create vault', exact: true }).click();
  const ready = await page.getByRole('heading', { name: 'Vault ready' }).boundingBox({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Open the vault', exact: true }).click();

  const icon = async (name: string) =>
    (await folders(page).getByRole('button', { name, exact: true }).locator('svg').boundingBox())
      ?.x ?? -1;
  await folders(page).getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByTestId('folder-name').fill('Work');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const all = await icon('All items');
  expect(await icon('Work')).toBeCloseTo(all, 0);
  expect(await icon('New folder')).toBeCloseTo(all, 0);
  await page.getByRole('button', { name: 'Folder actions', exact: true }).click();
  await page.getByRole('button', { name: 'New subfolder', exact: true }).click();
  await page.getByTestId('folder-name').fill('Clients');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  expect(await icon('Clients')).toBeGreaterThan(all + 8);

  await openSettings(page);
  // "Vault ready" starts where a page does.
  const settings = await page.getByRole('heading', { name: 'Settings', exact: true }).boundingBox();
  expect(ready?.x).toBeCloseTo(settings?.x ?? -1, 0);
  await expect(page.getByRole('region', { name: 'About', exact: true })).toBeVisible();

  await openDevices(page);
  await page.getByRole('button', { name: 'Pair a device', exact: true }).click();
  await openAdvanced(page);
  await page.getByTestId('stun-open').click();
  await page.getByRole('button', { name: 'Back to Devices', exact: true }).click();
  await expect(page.getByTestId('devices')).toBeVisible();
});

test('puts a device row actions and the merge card button under their text on a phone (D318)', async ({
  page,
}) => {
  await create(page, 375);
  const under = async (text: Locator, action: Locator) => {
    const [t, a] = await Promise.all([text.boundingBox(), action.boundingBox()]);
    if (!t || !a) throw new Error('the text and its action are shown');
    // The text takes the row's width, and the action starts below it.
    expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
  };
  await openDevices(page);
  const row = page.getByTestId('device').first();
  await under(row.getByTestId('device-label'), row.getByTestId('device-rename'));
  // The name stays on one line.
  const name = await row.getByTestId('device-label').boundingBox();
  expect(name?.height).toBeLessThan(30);
  await openSettings(page);
  await page.getByTestId('settings-backup').click();
  await under(page.getByText('Merge a backup', { exact: true }), page.getByTestId('merge-open'));
});

test('keeps each range hint of Locking in one line at 375 px in Portuguese (D318)', async ({
  page,
}) => {
  await create(page, 375);
  await inPortuguese(page);
  await page.getByRole('button', { name: 'Configurações', exact: true }).first().click();
  await page.getByTestId('settings-locking').click();
  const hints = page.getByText(/^de \d+ a \d+$/);
  await expect(hints).toHaveCount(3);
  const heights = await hints.evaluateAll((spans) =>
    spans.map((span) => span.getBoundingClientRect().height),
  );
  for (const height of heights) expect(height).toBeLessThan(24);
  // Pairing and sync end with a lock, and 0 locks at once on leaving the app (D93, D225).
  await expect(page.getByTestId('hidden-lock-hint')).toContainText(
    'Pareamento e sincronização também terminam quando o cofre bloqueia',
  );
});

test('starts the Notices page where the content of Settings starts, on a tablet and a desktop (D318)', async ({
  page,
}) => {
  for (const width of [800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    if (width === 800) await createVault(page, PASSWORD);
    else {
      await page.getByTestId('unlock-password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Unlock', exact: true }).click();
      await expect(unlockedSign(page)).toBeVisible({ timeout: 30_000 });
    }
    await openNotices(page);
    const notices = await page.getByRole('heading', { name: 'Notices', exact: true }).boundingBox();
    await openSettings(page);
    const settings = await page
      .getByRole('heading', { name: 'Settings', exact: true })
      .boundingBox();
    expect(notices?.x, `the Notices page's edge at ${String(width)} px`).toBeCloseTo(
      settings?.x ?? -1,
      0,
    );
  }
});

test('has no Back over Devices or the Settings index, main destinations, on a tablet and a desktop (D316, D318)', async ({
  page,
}) => {
  await create(page, 800);
  for (const width of [800, 1280]) {
    await resize(page, width);
    await openDevices(page);
    await expect(backButton(page), `Back over Devices at ${String(width)} px`).toHaveCount(0);
    await openSettings(page);
    await expect(backButton(page), `Back over Settings at ${String(width)} px`).toHaveCount(0);
    // A page of Settings keeps its Back to the index (D317).
    await page.getByTestId('settings-locking').click();
    await expect(backButton(page)).toBeVisible();
    await toList(page);
  }
});

test('keeps a draft, a revealed secret, the selection and the search across both breakpoints (D197)', async ({
  page,
}) => {
  await create(page, 1280);
  await newLogin(page);
  await page.getByTestId('search').fill('Harbor');
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const secret = page.getByTestId('secret-Password');
  await expect(secret).toHaveText(SECRET);
  for (const width of [390, 800, 1280, 800, 390]) {
    await resize(page, width);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(secret).toHaveText(SECRET);
  }
  // Mobile shows the detail alone; the list behind it kept the search.
  await backButton(page).click();
  await expect(page.getByTestId('search')).toHaveValue('Harbor');
  await expect(page.getByRole('button', { name: TITLE, exact: true })).toBeVisible();

  // A draft, with its secret revealed, survives every width.
  await resize(page, 1280);
  await page.getByTestId('search').fill('');
  await page.getByRole('button', { name: 'New item', exact: true }).click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.getByTestId('item-title').fill('Draft title');
  const password = page.getByTestId('input-Password');
  await password.fill('Draft-Secret-0042');
  await password.locator('..').getByRole('button', { name: 'Show', exact: true }).click();
  await expect(password).not.toHaveAttribute('type', 'password');
  for (const width of [390, 800, 1280, 390]) {
    await resize(page, width);
    await expect(page.getByTestId('item-title')).toHaveValue('Draft title');
    await expect(password).toHaveValue('Draft-Secret-0042');
    await expect(password).not.toHaveAttribute('type', 'password');
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Draft title' })).toBeVisible();
});

test('opens the tablet drawer over the list, and closes it by Escape, the backdrop or a choice (D197)', async ({
  page,
}) => {
  await create(page, 800);
  const toggle = page.getByRole('button', { name: 'Menu', exact: true });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(folders(page)).toBeVisible();
  // The focus moves into the drawer, to its first control.
  await expect(page.locator('#sidebar-drawer').locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(folders(page)).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();

  await toggle.click();
  await page.getByTestId('drawer-backdrop').click({ position: { x: 600, y: 300 } });
  await expect(folders(page)).toBeHidden();
  await expect(toggle).toBeFocused();

  await toggle.click();
  await folders(page).getByRole('button', { name: 'Trash', exact: true }).click();
  await expect(folders(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible();
  await expect(unlockedSign(page)).toBeVisible();
});

test("goes one screen back on the browser's back, through one entry that carries nothing (D167, D197)", async ({
  page,
}) => {
  await create(page, 390);
  const before = await page.evaluate(() => window.history.length);
  await newLogin(page);
  const heading = page.getByRole('heading', { name: TITLE });
  const row = page.getByRole('button', { name: TITLE, exact: true });
  const entry = () =>
    page.evaluate(() => ({
      length: window.history.length,
      state: window.history.state as unknown,
    }));
  expect(await entry()).toEqual({ length: before + 1, state: null });

  await page.goBack();
  await expect(heading).toBeHidden();
  await expect(row).toBeVisible();
  await expect(unlockedSign(page)).toBeVisible();

  // Deeper again: the same single entry, pushed again.
  await row.click();
  await expect(heading).toBeVisible();
  expect(await entry()).toEqual({ length: before + 1, state: null });
  await page.goBack();
  await expect(row).toBeVisible();

  // Settings on desktop goes back the same way.
  await resize(page, 1280);
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByTestId('settings-storage').click();
  await expect(page.getByTestId('device-storage')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'New item', exact: true })).toBeVisible();

  expect(new URL(page.url()).pathname).toBe('/');
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('');
});

test('asks before leaving an editor with changes, by Cancel, Back or the browser’s back (D234)', async ({
  page,
}) => {
  await create(page, 390);
  await page.getByRole('button', { name: 'New item', exact: true }).click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  const title = page.getByTestId('item-title');
  // The cursor starts in the title.
  await expect(title).toBeFocused();
  // Nothing typed: Cancel leaves at once.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(title).toHaveCount(0);

  await page.getByRole('button', { name: 'New item', exact: true }).click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await title.fill('Unsaved');
  // On a phone the note sits on a line of its own above the buttons, in one line (D318).
  const note = page.getByTestId('unsaved');
  const [noteBox, cancelBox] = await Promise.all([
    note.boundingBox(),
    page.getByRole('button', { name: 'Cancel', exact: true }).boundingBox(),
  ]);
  if (!noteBox || !cancelBox) throw new Error('the note and Cancel are shown');
  expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(cancelBox.y);
  expect(noteBox.height).toBeLessThan(24);
  const confirm = page.getByTestId('discard-confirm');
  for (const leave of [
    () => page.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => backButton(page).click(),
    () => page.goBack(),
  ]) {
    await leave();
    await expect(confirm).toContainText('not saved and will be lost');
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(title).toHaveValue('Unsaved');
  }
  // Held by the browser's back, the entry is pushed again: the next back asks again.
  await page.goBack();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(title).toHaveCount(0);
  await expect(unlockedSign(page)).toBeVisible();

  // A refused save puts the cursor in the field it marks.
  await page.getByRole('button', { name: 'New item', exact: true }).click();
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.getByTestId('input-Password').fill(SECRET);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
});

test('starts a new item with N, never from a text field, the editor or the trash (D197)', async ({
  page,
}) => {
  await create(page, 1280);
  const picker = page.getByRole('button', { name: 'Login', exact: true });
  const blur = () =>
    page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });

  // In a text field, N is typed.
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('search')).toBeFocused();
  await page.keyboard.press('n');
  await expect(page.getByTestId('search')).toHaveValue('n');
  await expect(picker).toHaveCount(0);
  await page.getByTestId('search').fill('');

  await blur();
  await page.keyboard.press('n');
  await expect(picker).toBeVisible();
  await picker.click();
  await page.getByTestId('item-title').fill('Draft title');
  // The editor keeps its draft.
  await blur();
  await page.keyboard.press('n');
  await expect(page.getByTestId('item-title')).toHaveValue('Draft title');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();

  await folders(page).getByRole('button', { name: 'Trash', exact: true }).click();
  await blur();
  await page.keyboard.press('n');
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible();
});

test.describe('on a coarse pointer', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Only Chromium emulates a touch screen with a coarse pointer (isMobile)',
  );
  // Reduced motion measures each control at rest, not while a pressed button scales back (D236).
  test.use({ hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

  /** Every visible control under 44 px tall; a checkbox or radio button counts by its label. */
  function smallTargets(page: Page): Promise<string[]> {
    return page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'button, select, textarea, input:not([type=checkbox]):not([type=radio]), label:has(> input[type=checkbox]), label:has(> input[type=radio])',
        ),
      ).flatMap((e) => {
        const { width, height } = e.getBoundingClientRect();
        if (width === 0 || height >= 44) return [];
        const name = e.getAttribute('aria-label') ?? e.textContent.trim().slice(0, 40);
        return [`${e.tagName} "${name}" ${String(Math.round(height))}px`];
      }),
    );
  }

  test('keeps the search without its shortcut on a phone (D314)', async ({ page }) => {
    await create(page, 390);
    await expect(page.getByTestId('search')).toHaveAttribute('placeholder', 'Search');
    await expect(page.locator('kbd')).toHaveCount(0);
  });

  test('makes every control at least 44 px tall, in every layout (D197)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await startScreen(page);
    expect(await smallTargets(page), 'the first screen').toEqual([]);
    await createVault(page, PASSWORD);
    await newLogin(page);
    // The star, the repeated password's note, the order and the filters of Phase 13 (D361).
    await everydayLogins(page);

    for (const [layout, width] of WIDTHS) {
      await resize(page, width);
      if (layout === 'mobile') {
        expect(await smallTargets(page), `${layout}: an item`).toEqual([]);
        await backButton(page).click();
      } else if (layout === 'tablet') {
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
        await expect(folders(page)).toBeVisible();
        expect(await smallTargets(page), `${layout}: the drawer`).toEqual([]);
        await page.keyboard.press('Escape');
      }
      expect(await smallTargets(page), `${layout}: the vault`).toEqual([]);
      await page.getByRole('button', { name: 'New item', exact: true }).click();
      await page.getByRole('button', { name: 'Login', exact: true }).click();
      await page.getByRole('button', { name: 'Generate', exact: true }).click();
      await expect(page.getByTestId('generator-entropy')).toBeVisible();
      expect(await smallTargets(page), `${layout}: the editor and its generator`).toEqual([]);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await openSettings(page);
      expect(await smallTargets(page), `${layout}: Settings`).toEqual([]);
      for (const row of ['copies', 'health', 'backup', 'storage'] as const) {
        await page.getByTestId(`settings-${row}`).click();
        if (row === 'health') {
          await expect(page.getByRole('button', { name: 'Open: Forum' }).first()).toBeVisible();
        }
        expect(await smallTargets(page), `${layout}: Settings, ${row}`).toEqual([]);
        await backButton(page).click();
      }
      await openDevices(page);
      expect(await smallTargets(page), `${layout}: Devices`).toEqual([]);
      await toList(page);
    }

    await page.getByRole('button', { name: /^Lock( now)?$/ }).click();
    await expect(page.getByTestId('unlock-password')).toBeVisible();
    expect(await smallTargets(page), 'the unlock screen').toEqual([]);
  });
});

test('heads a phone screen with its title or Back beside Lock, fixed, over the bottom bar (D365)', async ({
  page,
}) => {
  await create(page, 390);
  const header = page.getByRole('banner');
  const lock = header.getByRole('button', { name: 'Lock', exact: true });
  const tabs = page.getByRole('contentinfo');
  const middle = async (l: Locator) => {
    const box = await l.boundingBox();
    if (!box) throw new Error('shown');
    return box.y + box.height / 2;
  };
  const besideLock = async (l: Locator) => {
    expect(Math.abs((await middle(l)) - (await middle(lock)))).toBeLessThan(4);
  };

  // The main destinations: the title, once, on Lock's line.
  for (const name of ['Items', 'Trash', 'Devices', 'Settings']) {
    await tabs.getByRole('button', { name, exact: true }).click();
    const title = page.getByRole('heading', { name, exact: true });
    await expect(title).toHaveCount(1);
    await besideLock(header.getByRole('heading', { name, exact: true }));
    await expect(backButton(page)).toHaveCount(0);
  }

  // A page of Settings: Back names where it leads, and Lock stays in sight as the page scrolls.
  await page.getByTestId('settings-copies').click();
  const back = header.getByRole('button', { name: 'Back to Settings', exact: true });
  await expect(back).toHaveText('Settings');
  await besideLock(back);
  await expect(header.getByRole('heading')).toHaveCount(0);
  await expect(tabs.getByRole('button', { name: 'Settings' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const before = await middle(lock);
  await page.getByTestId('scroller').evaluate((e) => {
    e.scrollTo(0, e.scrollHeight);
  });
  expect(await middle(lock)).toBe(before);

  // The next destination opens at its top: its title, in the header, is outside what scrolls.
  await tabs.getByRole('button', { name: 'Devices', exact: true }).click();
  await expect(header.getByRole('heading', { name: 'Devices', exact: true })).toBeFocused();
  await expect(page.getByTestId('scroller')).toHaveJSProperty('scrollTop', 0);

  // The item editor's main action takes the foot; the item keeps the bar, on the list it came from.
  await tabs.getByRole('button', { name: 'Items', exact: true }).click();
  await newLogin(page);
  await expect(tabs.getByRole('button', { name: 'Items' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(tabs).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  // A wizard hides the bar, and its Cancel fits beside Lock.
  await tabs.getByRole('button', { name: 'Devices', exact: true }).click();
  await page.getByTestId('invite-start').click();
  await expect(tabs).toBeHidden();
  await besideLock(header.getByRole('button', { name: 'Cancel', exact: true }));

  // The longest title gives way to Lock on the narrowest phone.
  await header.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await tabs.getByRole('button', { name: 'Settings', exact: true }).click();
  const title = await header.getByRole('heading').boundingBox();
  const lockBox = await lock.boundingBox();
  if (!title || !lockBox) throw new Error('shown');
  expect(title.x + title.width).toBeLessThanOrEqual(lockBox.x);
});

test('shows the status card in a desktop sidebar and a phone status line above the list (D316)', async ({
  page,
}) => {
  await create(page, 1280);
  // The card holds the lock state, the notices, the last backup; Lock now sits under it.
  const card = page.getByTestId('status-card');
  await expect(card.getByTestId('lock-state')).toHaveText('Unlocked');
  await expect(card.getByTestId('notices-open')).toHaveText(/^\d+ notices$/);
  await expect(card.getByTestId('status-backup')).toHaveText('No backup yet');
  const sidebar = await page.getByRole('complementary').boundingBox();
  const box = await card.boundingBox();
  if (!sidebar || !box) throw new Error('the sidebar and its card are shown');
  expect(box.x + box.width).toBeLessThanOrEqual(sidebar.x + sidebar.width);

  // A phone: the header keeps the lock state, and the notices' line sits between the search and
  // the list, the first steps of an empty vault under it.
  await resize(page, 390);
  await expect(card).toBeHidden();
  const line = page.getByTestId('notices-open').locator('visible=true');
  await expect(line).toHaveText(/^\d+ notices · /);
  const [search, status, steps] = await Promise.all([
    page.getByTestId('search').boundingBox(),
    line.boundingBox(),
    page.getByRole('region', { name: 'First steps' }).boundingBox(),
  ]);
  if (!search || !status || !steps) throw new Error('the search, the line and the list are shown');
  expect(status.y).toBeGreaterThanOrEqual(search.y + search.height);
  expect(steps.y).toBeGreaterThanOrEqual(status.y + status.height);
  await noOverflow(page, 'the status line');
});

test.describe('a phone with automatic sync live', () => {
  // As automatic-sync.spec.ts: Firefox gathers no ICE candidate on `localhost`, WebKit on the Linux
  // runner does not connect over mDNS names (D203), and the pairing runs Argon2id twice (D9).
  test.use({ baseURL: PAIRING_URL });
  test.setTimeout(300_000);
  test.beforeEach(({ browserName }) => {
    test.skip(
      browserName === 'webkit' && process.platform === 'linux',
      'WebKit on Linux does not connect over mDNS names only',
    );
  });

  test('shows the live sync under a notice in the status line, above the list (D357)', async ({
    browser,
  }) => {
    const relay = nostrRelay();
    const [a, b] = await Promise.all(
      [0, 1].map(async () => {
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await relay(context);
        return context.newPage();
      }),
    );
    if (!a || !b) throw new Error('two devices');
    await create(a, 1280);
    await b.goto('/');
    await pair(a, b, PASSWORD);
    for (const page of [a, b]) await turnOn(page);

    // B just joined: "A backup is due" takes the line, and the automatic session shows under it.
    await resize(b, 390);
    await openList(b);
    const notice = b.getByTestId('notices-open').locator('visible=true');
    const live = b.getByTestId('live-sync').locator('visible=true');
    await expect(notice).toHaveText(/^\d+ notices? · /);
    await expect(live).toContainText('Live with', { timeout: 60_000 });
    await expect(live.getByTestId('live-sync-show')).toBeVisible();
    await expect(b.getByTestId('status-line')).toHaveCount(0);
    const [top, under, steps] = await Promise.all([
      notice.boundingBox(),
      live.boundingBox(),
      b.getByRole('region', { name: 'First steps' }).boundingBox(),
    ]);
    if (!top || !under || !steps)
      throw new Error('the notice, the live line and the list are shown');
    expect(under.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(steps.y).toBeGreaterThanOrEqual(under.y + under.height);
    await noOverflow(b, 'the status line with the live sync');
  });
});

for (const [layout, width] of WIDTHS) {
  test(`shows the lock state on every vault screen, Vault ready, Notices, an item's history and editor and each wizard included, ${layout} (D15, D316)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const state = unlockedSign(page);
    await confirmPhrase(page);
    await page.getByTestId('new-password').fill(PASSWORD);
    await page.getByTestId('confirm-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create vault', exact: true }).click();
    await expect(page.getByTestId('ready')).toBeVisible({ timeout: 30_000 });
    await expect(state, 'on Vault ready').toBeVisible();
    await page.getByRole('button', { name: 'Open the vault', exact: true }).click();

    await openNotices(page);
    await expect(state, 'on Notices').toBeVisible();
    await toList(page);
    await newLogin(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(state, 'in the editor').toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'History' }).first()).toBeVisible();
    await expect(state, 'in the history').toBeVisible();

    await toList(page);
    await openDevices(page);
    await page.getByTestId('invite-start').click();
    await expect(page.getByTestId('wizard')).toBeVisible();
    await expect(state, 'in a pairing').toBeVisible();
    await toList(page);
    await openSettingsPage(page, 'merge');
    await expect(page.getByTestId('wizard')).toBeVisible();
    await expect(state, 'in a merge').toBeVisible();
  });
}

test.describe("a pairing's error screen", () => {
  // Firefox gathers no ICE candidate on `localhost`: the pairing runs on 127.0.0.1.
  test.use({ baseURL: PAIRING_URL });

  test("puts a pairing's error screen actions at the foot of a phone screen, without overflow (D316)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    // The app reads the clock it found at load: a fake one goes in before (it runs at real speed).
    await page.clock.install();
    await page.goto('/');
    await createVault(page, PASSWORD);
    await expirePairing(page, PASSWORD);
    await expect(page.getByRole('contentinfo')).toBeHidden();
    const bar = await wizardBar(page);
    expect(bar.gap, 'the error screen bar, from the foot of the screen').toBeLessThanOrEqual(24);
    expect(bar.ground, 'the error screen bar takes the page ground').toBe(true);
    await expect(unlockedSign(page)).toBeVisible();
    await noOverflow(page, "a pairing's error screen");
  });
});
