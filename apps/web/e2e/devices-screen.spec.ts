import { type Page, expect, test } from '@playwright/test';

import { PAIRING_URL } from '../playwright.config';
import { createVault, openSettingsPage } from './create';
import { nostrRelay, pair, turnOn } from './relay';

// Playwright keeps a context opened by hand until its browser exits, so memory grows test by test.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((c) => c.close())));

// Devices read at a glance (D361): Pair is the one primary action, the list comes first, then the
// automatic sync card with its state, then Re-admit, saying when to use it.

// Creation and the pairing each run Argon2id at about 1 s (D9).
test.setTimeout(180_000);

test.beforeEach(({ browserName }) => {
  // As sync.spec.ts: WebKit on the Linux runner does not connect over mDNS names (D203).
  test.skip(
    browserName === 'webkit' && process.platform === 'linux',
    'WebKit on Linux does not connect over mDNS names only',
  );
});

// Firefox gathers no ICE candidate on `localhost` (playwright.config.ts).
test.use({ baseURL: PAIRING_URL });

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';

const top = async (page: Page, testId: string) =>
  (await page.getByTestId(testId).first().boundingBox())?.y ?? NaN;

/** The buttons drawn as the primary action. */
const primaries = (page: Page) => page.getByTestId('devices').locator('button.bg-accent');

test('Devices shows the list first, one primary action, the automatic sync card and Re-admit (D361)', async ({
  browser,
}) => {
  const relay = nostrRelay();
  const pages = await Promise.all(
    [0, 1].map(async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await relay(context);
      const page = await context.newPage();
      await page.goto('/');
      return page;
    }),
  );
  const [a, b] = pages as [Page, Page];
  await createVault(a, PASSWORD);
  await openSettingsPage(a, 'devices');
  // The only device: nothing to sync with, so no automatic sync card.
  await expect(a.getByTestId('devices-only')).toBeVisible();
  await expect(a.getByTestId('relay-open')).toHaveCount(0);
  await expect(primaries(a)).toHaveText(['Pair a device…']);

  await pair(a, b, PASSWORD);
  await expect(a.getByTestId('device')).toHaveCount(2);
  for (const width of [375, 800, 1280]) {
    await a.setViewportSize({ width, height: 900 });
    await expect(primaries(a)).toHaveText(['Pair a device…']);
    await expect
      .poll(async () => {
        const order = [
          await top(a, 'invite-start'),
          await top(a, 'device'),
          await top(a, 'relay-open'),
          await top(a, 'readmission-start'),
        ];
        return order.every((y, i) => i === 0 || y > (order[i - 1] ?? NaN));
      })
      .toBe(true);
  }
  await expect(a.getByTestId('relay-state')).toHaveText('Off');
  await expect(a.getByTestId('relay-open')).toHaveText('Set up relays');
  await expect(a.getByTestId('devices')).toContainText(
    'Re-admit a device that already has this vault but came back from a backup, or that never talked to this one.',
  );

  await turnOn(a);
  await expect(a.getByTestId('relay-state')).toHaveText('On');
  await expect(a.getByTestId('relay-open')).toHaveText('Relays');
  await expect(a.getByTestId('devices')).toContainText('Relays set up: 1.');

  // Any wizard on the page leaves only the heading beside it (D254).
  await a.getByTestId('device-sync').click();
  await expect(a.getByTestId('wizard')).toBeVisible();
  await expect(a.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
  for (const id of ['invite-start', 'device', 'relay-open', 'readmission-start'])
    await expect(a.getByTestId(id).first()).toBeHidden();
});
