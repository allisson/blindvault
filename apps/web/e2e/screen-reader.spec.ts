// What a screen reader reads (UX Gate, D241): the accessibility tree of each screen of the main
// flow, the tree VoiceOver and NVDA read, compared with what the screen must say: each heading, each
// control by its role and name, a secret read as "Hidden", each error as an alert, the clipboard note
// as a status and the discard confirmation as a named dialog. The templates are partial: a node they
// leave out may be there, a node they list must be, in that order. Each runs at the three widths.

import { type Locator, type Page, expect, test } from '@playwright/test';

import { THEMES, WIDTHS, audit } from './axe';
import {
  answerConfirmation,
  createVault,
  everydayLogins,
  openDevices,
  openSettingsPage,
  openVault,
  readPhrase,
  startScreen,
  toList,
} from './create';
import { expirePairing } from './expired';
import { lock } from './lock';
import { PAIRING_URL } from '../playwright.config';

// Creating a vault calibrates Argon2id at about 1 s (D9), and the unlock runs it again.
test.setTimeout(180_000);

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const TOTP =
  'otpauth://totp/ACME:ana@acme.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME';
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  // The clipboard write succeeds the same way in every browser (see totp.spec.ts).
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.resolve() });
  });
});

for (const [layout, width] of WIDTHS) {
  test(`the main flow reads as it should to a screen reader, ${layout} (D241)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const main = page.getByRole('main');

    await startScreen(page);
    await expect(main).toMatchAriaSnapshot(`
      - text: BlindVault
      - heading /stays on your devices/ [level=1]
      - paragraph: /no account and no server/
      - list:
        - listitem: /can reset your local password/
        - listitem: /Recovery Phrase and a backup/
      - heading "How do you want to start?" [level=2]
      - button "Create a new vault"
      - button "Pair with an existing device"
      - button "Restore from a backup"
    `);

    const words = await readPhrase(page);
    await expect(main).toMatchAriaSnapshot(`
      - heading "Create a vault" [level=1]
      - heading "Your Recovery Phrase" [level=2]
      - list:
        - listitem: /^1 [a-z]+$/
        - listitem: /^24 [a-z]+$/
      - note: /Do not take a screenshot/
      - paragraph: /shown only now/
      - button "I wrote them down"
    `);

    await button(page, 'I wrote them down').click();
    await expect(main).toMatchAriaSnapshot(`
      - heading "Confirm the Recovery Phrase" [level=1]
      - textbox /^Word \\d+$/
      - textbox /^Word \\d+$/
      - textbox /^Word \\d+$/
      - button "Confirm" [disabled]
    `);

    await answerConfirmation(page, words);
    await expect(page.getByTestId('new-password')).toBeVisible();
    await expect(main).toMatchAriaSnapshot(`
      - heading "Create a vault" [level=1]
      - textbox "Local password"
      - textbox "Repeat the password"
      - paragraph: /Do not let the browser save this password/
      - button "Create vault" [disabled]
    `);

    await page.getByTestId('new-password').fill(PASSWORD);
    await page.getByTestId('confirm-password').fill(PASSWORD);
    await button(page, 'Create vault').click();
    await expect(page.getByTestId('ready')).toBeVisible({ timeout: 60_000 });
    // The passkey step is left out: it shows only where the browser supports passkeys, and
    // WebKit on Linux does not.
    await expect(main).toMatchAriaSnapshot(`
      - region "Vault ready":
        - heading "Vault ready" [level=1]
        - list:
          - listitem:
            - button "Make a backup"
          - listitem:
            - button "Pair a device"
        - button "Open the vault"
    `);

    // The folder tree is left out: on a tablet it waits in its drawer, out of the tree (D197). So is
    // New item, which a phone has in its header (D245). A phone's list holds the first steps; a
    // wider screen shows them in the detail beside it (D316).
    await openVault(page);
    const steps = (level: number, indent: string) =>
      [
        '- region "First steps":',
        `  - heading "First steps" [level=${String(level)}]`,
        '  - paragraph: "Your vault lives only on your devices. To start:"',
        '  - list:',
        '    - listitem:',
        '      - img "Done"',
        '      - text: Create the vault and keep its Recovery Phrase',
        '    - listitem:',
        '      - text: "Add your first item: a login, a card, a secure note…"',
        '      - button "Add an item"',
        '    - listitem:',
        '      - text: Import from another password manager.',
        '      - button "Import"',
        '    - listitem:',
        '      - text: Pair another device, so the vault has a second copy you can sync with.',
        '      - button "Pair a device"',
      ]
        .map((line) => `\n${indent}${line}`)
        .join('');
    await expect(main).toMatchAriaSnapshot(
      layout === 'mobile'
        ? `
      - region "Items":
        - searchbox "Search"${steps(3, '        ')}`
        : `
      - region "All items":
        - heading "All items" [level=2]
        - searchbox "Search"
        - paragraph: No items yet.
      - region "Details":${steps(2, '        ')}`,
    );

    if (layout === 'mobile') {
      // The title shares its line with Lock and New item, in the header (D365).
      await expect(page.getByRole('banner')).toMatchAriaSnapshot(`
        - heading "Items" [level=2]
        - button "Lock"
        - button "New item"
      `);
    }

    // A refused save: the field is invalid and the reason is an alert, at the field and the button.
    await button(page, 'New item').click();
    await button(page, 'Login').click();
    await button(page, 'Save').click();
    await expect(page.getByText('Enter a title.')).toBeVisible();
    await expect(main).toMatchAriaSnapshot(`
      - region "Details":
        - 'heading "New item: Login" [level=1]'
        - textbox "Title" [invalid]
        - alert: Enter a title.
        - textbox "Password"
        - button "Show"
        - button "Generate"
        - alert: Fix the fields marked above.
        - button "Cancel"
        - button "Save"
    `);

    // An item: the secret is read as "Hidden", and a copy is announced with its clipboard note.
    await page.getByTestId('item-title').fill('Harbor');
    await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Granite');
    await button(page, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Harbor', level: 1 })).toBeVisible();
    await expect(main).toMatchAriaSnapshot(`
      - region "Details":
        - article "Harbor":
          - heading "Harbor" [level=1]
          - list:
            - listitem: Login
          - button "Edit"
          - button "More actions"
          - region "Login":
            - heading "Login" [level=2]
            - term: Password
            - definition:
              - text: Hidden
              - button "Show"
              - 'button "Copy: Password"'
    `);
    await button(page, 'Copy: Password').click();
    await expect(page.locator('body')).toMatchAriaSnapshot(`
      - status:
        - paragraph: /clear the clipboard in \\d+ s .* not guaranteed/
    `);

    // The discard confirmation is a dialog named by its title (D316).
    await button(page, 'Edit').click();
    await page.getByTestId('item-title').fill('Harbor Bank');
    await button(page, 'Cancel').click();
    // On a phone, a bottom sheet with the action first (D250).
    const buttons = layout === 'mobile' ? ['Discard', 'Keep editing'] : ['Keep editing', 'Discard'];
    await expect(page.getByRole('dialog')).toMatchAriaSnapshot(`
      - dialog "Discard the changes?":
        - heading "Discard the changes?" [level=2]
        - paragraph: What you changed in Harbor is not saved yet and will be lost.
        - button "${buttons[0] ?? ''}"
        - button "${buttons[1] ?? ''}"
    `);
    await button(page, 'Discard').click();

    // A wrong password is an alert beside the invalid field, and every way out stays (D316).
    await lock(page);
    await page.getByTestId('unlock-password').fill('wrong-password-0000');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Wrong password.')).toBeVisible({ timeout: 30_000 });
    await expect(main).toMatchAriaSnapshot(`
      - text: BlindVault Locked
      - heading "Unlock the vault" [level=1]
      - textbox "Local password" [invalid]
      - alert: Wrong password. Check caps lock and the keyboard layout.
      - button "Unlock" [disabled]
      - region "Can’t unlock?":
        - heading "Can’t unlock?" [level=2]
        - list:
          - listitem:
            - button "Forgot the password?"
          - listitem:
            - button "Replace with a backup…"
          - listitem:
            - button "Replace by pairing with another device…"
          - listitem:
            - button "Erase this vault from this device…"
    `);
  });

  test(`the D254 controls read as they should to a screen reader, ${layout} (D246, D248, D250, D254)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await createVault(page, PASSWORD);
    const main = page.getByRole('main');
    const body = page.locator('body');

    // The TOTP ring is left out: the code and the seconds left are read as text (D248).
    await button(page, 'New item').click();
    await button(page, 'Login').click();
    await page.getByTestId('item-title').fill('Harbor');
    await page.getByTestId('input-Password').fill('Tulip-Orbit-5528-Granite');
    await page.getByTestId('add-field').click();
    await page.getByTestId('add-field-totp').click();
    await page.getByTestId('custom-label').fill('2FA');
    await page.getByTestId('input-2FA').fill(TOTP);
    await button(page, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Harbor', level: 1 })).toBeVisible();
    // A TOTP takes a card of its own, outside the titled ones (D316).
    await expect(main).toMatchAriaSnapshot(`
      - article "Harbor":
        - term: 2FA
        - definition:
          - text: /^Current code \\d\\d\\d \\d\\d\\d Changes in \\d+ s$/
          - 'button "Copy code: 2FA"'
          - paragraph: ACME · ana@acme.example
          - text: TOTP secret Hidden
    `);

    // The "…" menu: its actions follow its button, a disclosure (D245).
    await button(page, 'More actions').click();
    await expect(main).toMatchAriaSnapshot(`
      - article "Harbor":
        - heading "Harbor" [level=1]
        - button "Edit"
        - button "More actions"${layout === 'mobile' ? '\n        - heading "More actions" [level=2]' : ''}
        - button "Duplicate"
        - button "History"
        - separator
        - button "Move to trash"${layout === 'mobile' ? '\n        - button "Cancel"' : ''}
    `);
    await page.keyboard.press('Escape');

    // The rich row: the title names it, Copy names its item, and the toast is a status (D246, D250).
    await toList(page);
    await button(page, 'Copy password: Harbor').click();
    await expect(body).toMatchAriaSnapshot(`
      - main:
        - region "${layout === 'mobile' ? 'Items' : 'All items'}":
          - list:
            - listitem:
              - button "Harbor"
              - 'button "Copy password: Harbor"'
      - status:
        - paragraph: /^Copied\\. .* not guaranteed\\.$/
    `);

    // A pill expands into its choices, the one in force pressed; on a phone, a bottom sheet. A
    // desktop shows the choices as chips, with no pill (D316).
    await button(page, 'New item').click();
    await button(page, 'Secure note').click();
    await page.getByTestId('item-title').fill('Memo');
    await button(page, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Memo', level: 1 })).toBeVisible();
    await toList(page);
    if (layout !== 'desktop') await page.getByTestId('type-pill').click();
    await expect(main).toMatchAriaSnapshot(`
      - region "${layout === 'mobile' ? 'Items' : 'All items'}":${layout === 'desktop' ? '' : '\n        - button "Types" [expanded]'}
        - group "Filter by type":
          - button ${layout === 'desktop' ? '"All 2"' : '"All types"'} [pressed]
          - button ${layout === 'desktop' ? '"Login 1"' : '"Login"'}
          - button ${layout === 'desktop' ? '"Secure note 1"' : '"Secure note"'}
    `);
    if (layout !== 'desktop') await page.keyboard.press('Escape');
    if (layout === 'mobile') {
      await page.getByTestId('folder-pill').click();
      await expect(main).toMatchAriaSnapshot(`
        - region "Items":
          - button "Folders" [expanded]
          - navigation "Folders":
            - button "All items"
            - heading "Folders" [level=2]
      `);
      await page.keyboard.press('Escape');
    }

    // Show password: a toggle named by what it does, pressed while the password shows (D254).
    await lock(page);
    await expect(main).toMatchAriaSnapshot(`
      - textbox "Local password"
      - button "Show password" [pressed=false]
    `);
    await button(page, 'Show password').click();
    await expect(main).toMatchAriaSnapshot(`
      - textbox "Local password"
      - button "Hide password" [pressed]
    `);
  });
}

for (const [layout, width] of WIDTHS) {
  test(`the sidebar, the bottom bar, the status card and Devices read as they should to a screen reader, ${layout} (D316)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await createVault(page, PASSWORD);
    const body = page.locator('body');

    // The way around and the status: a desktop's sidebar with its status card; a tablet's header
    // with the notices' pill, the same sidebar in Menu's drawer; a phone's header, its status line
    // above the list and its bottom bar of four tabs, the page shown marked as current (D316).
    // WebKit's plain Safari tab adds a notice of its own, so the count is any.
    if (layout === 'desktop') {
      await expect(body).toMatchAriaSnapshot(`
        - complementary:
          - text: BlindVault
          - navigation "Folders":
            - button "All items"
          - navigation "Navigation":
            - button "Devices"
            - button "Settings"
          - region "Notices":
            - text: Unlocked
            - button /^\\d+ notices$/
            - button "No backup yet"
          - button "Lock now"
      `);
    } else if (layout === 'tablet') {
      await expect(body).toMatchAriaSnapshot(`
        - banner:
          - button "Menu"
          - text: BlindVault
          - button /^\\d+ notices$/
          - button "Lock"
      `);
      await button(page, 'Menu').click();
      await expect(page.locator('#sidebar-drawer')).toMatchAriaSnapshot(`
        - navigation "Folders":
          - button "All items"
        - navigation "Navigation":
          - button "Devices"
          - button "Settings"
        - region "Notices":
          - button /^\\d+ notices$/
          - button "No backup yet"
        - button "Lock now"
      `);
      await page.keyboard.press('Escape');
    } else {
      await expect(body).toMatchAriaSnapshot(`
        - banner:
          - heading "Items" [level=2]
          - button "Lock"
          - button "New item"
        - main:
          - region "Items":
            - searchbox "Search"
            - button /^\\d+ notices · /
        - contentinfo:
          - button "Items"
          - button "Trash"
          - button "Devices"
          - button "Settings"
      `);
      await expect(button(page.getByRole('contentinfo'), 'Items')).toHaveAttribute(
        'aria-current',
        'page',
      );
    }

    // Devices: its title, the one-device card with its two actions, this device's row and the
    // re-admission (D316).
    await openDevices(page);
    if (layout === 'mobile') {
      // On a phone the title is in the header (D365).
      await expect(page.getByRole('banner')).toMatchAriaSnapshot(`
        - heading "Devices" [level=1]
        - button "Lock"
      `);
    }
    await expect(page.getByRole('main')).toMatchAriaSnapshot(`
      - main:
        ${layout === 'mobile' ? '' : '- heading "Devices" [level=1]'}
        - heading "Only this device has the vault" [level=2]
        - paragraph: /only device of this vault/
        - button "Pair a device"
        - button "Make a backup"
        - list:
          - listitem:
            - text: /This device Registered on /
            - button "Rename"
        - heading "Is a device missing from this list?" [level=2]
        - paragraph: /came back from a backup, or that never talked to this one/
        - button "Re-admit a device"
    `);
    if (layout === 'mobile') {
      await expect(button(page.getByRole('contentinfo'), 'Devices')).toHaveAttribute(
        'aria-current',
        'page',
      );
    } else {
      if (layout === 'tablet') await button(page, 'Menu').click();
      await expect(
        button(page.getByRole('navigation', { name: 'Navigation' }), 'Devices'),
      ).toHaveAttribute('aria-current', 'page');
    }
  });
}

for (const [layout, width] of WIDTHS) {
  test(`favorites, the order, Password health and Recovery read as they should to a screen reader, ${layout} (D361)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await createVault(page, PASSWORD);
    await everydayLogins(page);
    const main = page.getByRole('main');

    // The star is a toggle; a weak and repeated password says so in words, and stays hidden.
    await expect(main).toMatchAriaSnapshot(`
      - article "Forum":
        - heading "Forum" [level=1]
        - button "Favorite" [pressed]
        - region "Login":
          - term: Password Weak Repeated
          - definition:
            - text: Hidden
            - button "Show"
            - 'button "Copy: Password"'
            - text: Also used in Atlas.
            - button "See password health"
    `);

    // The favorite comes first in the list and is described as one.
    await toList(page);
    await expect(button(page, 'Forum')).toHaveAccessibleDescription(/^Favorite/);
    await page.getByTestId('sort-pill').click();
    await expect(main).toMatchAriaSnapshot(`
      - 'button "Sort items: Name" [expanded]'
      - radiogroup "Sort items":
        - radio "Name" [checked]
        - radio "Last change"
    `);
    await page.keyboard.press('Escape');

    // The end of the check is a status; each list is a named region, each reason is text.
    await openSettingsPage(page, 'health');
    await expect(page.getByTestId('health')).toHaveAttribute('data-running', 'false', {
      timeout: 30_000,
    });
    await expect(main).toMatchAriaSnapshot(`
      - region "Repeated":
        - heading "Repeated" [level=2]
        - heading "Same password in 2 logins" [level=3]
        - list:
          - listitem:
            - text: Atlas
            - 'button "Open: Atlas"'
          - listitem:
            - text: Forum
            - 'button "Open: Forum"'
      - region "Weak":
        - heading "Weak" [level=2]
        - list:
          - listitem:
            - text: /Atlas.*A very common password/
            - 'button "Open: Atlas"'
      - status:
        - paragraph: /2 logins with a password checked/
    `);

    // Recovery: the headline, a region for each copy, and what the app cannot know.
    await openSettingsPage(page, 'copies');
    await expect(main).toMatchAriaSnapshot(`
      - heading "Only this device has the recent data" [level=2]
      - paragraph: No backup was made on this device, and no other device is paired.
      - region "Backup":
        - button "Make a backup"
      - region "Other devices":
        - button "Pair a device"
      - region "Recovery Phrase":
        - button "Check the phrase"
      - region "What BlindVault cannot know":
        - list:
          - listitem: Where the backup file is, and whether it still exists.
          - listitem: Whether you still have the 24 words.
          - listitem: Whether the other devices are still with you.
    `);
  });
}

test.describe("a pairing's error screen", () => {
  // Firefox gathers no ICE candidate on `localhost`: the pairing runs on 127.0.0.1.
  test.use({ baseURL: PAIRING_URL });

  for (const [layout, width] of WIDTHS) {
    test(`a pairing's error screen reads as it should to a screen reader, with no axe violation, ${layout} (D238, D316)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      // The app reads the clock it found at load: a fake one goes in before (it runs at real speed).
      await page.clock.install();
      await page.goto('/');
      await createVault(page, PASSWORD);
      await expirePairing(page, PASSWORD);
      if (layout === 'mobile') {
        // On a phone the title is in the header (D365).
        await expect(page.getByRole('banner')).toMatchAriaSnapshot(`
          - heading "Devices" [level=1]
          - button "Lock"
        `);
      }
      // What happened is an alert, then what to do and the two ways out (D316).
      await expect(page.getByRole('main')).toMatchAriaSnapshot(`
        - main:
          ${layout === 'mobile' ? '' : '- heading "Devices" [level=1]'}
          - heading "Pair a device" [level=2]
          - heading "The pairing expired" [level=3]
          - alert: The pairing took too long and expired.
          - paragraph: What to do
          - paragraph: /come back to the app soon/
          - button "Start again"
          - button "Open Locking"
      `);
      for (const theme of THEMES) {
        await page.emulateMedia({ colorScheme: theme });
        await audit(page, `a pairing's error screen, ${theme} theme`);
      }
    });
  }
});
