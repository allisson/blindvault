import { type Page, expect, test } from '@playwright/test';

import { audit } from './axe';
import { backButton, createVault, openSettingsPage, toList } from './create';
import { lock } from './lock';
import { storedPlaintext } from './stored';

// Password health (overview §13.1, D361, D362): the weak and the repeated passwords, computed in a
// worker while the page is open, and what CRYPTO-INV-035 forbids.

test.setTimeout(180_000);

// Else axe can read a toast's text halfway through its fade.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
const WEAK = 'password1';
const STRONG = 'Tulip-Orbit-5528-Granite-Lantern';
const SHARED = 'Meadow-Copper-7741-Willow-Anchor';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

interface Spy {
  sent: unknown[];
  answers: unknown[];
  /** Answers are kept in `release` until it is called. */
  hold: boolean;
  release: (() => void)[];
  fail: boolean;
}
type SpyWindow = Window & { spy: Spy };

/** Records what the strength worker receives and answers, and can hold an answer or fail. */
async function spyOnWorker(page: Page, fail = false) {
  await page.addInitScript((fail) => {
    const spy: Spy = { sent: [], answers: [], hold: false, release: [], fail };
    (window as unknown as SpyWindow).spy = spy;
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes('strength.worker')) return;
        const post = this.postMessage.bind(this) as (message: unknown) => void;
        this.postMessage = (...args: unknown[]) => {
          spy.sent.push(args.length === 1 ? args[0] : args);
          if (spy.fail)
            setTimeout(() => this.dispatchEvent(new Event('error', { cancelable: true })));
          else post(args[0]);
        };
        this.addEventListener('message', (event) => {
          if ((event as MessageEvent & { held?: boolean }).held) return;
          spy.answers.push(event.data);
          if (!spy.hold) return;
          event.stopImmediatePropagation();
          spy.release.push(() => {
            const again = Object.assign(
              new MessageEvent('message', { data: event.data as unknown }),
              {
                held: true,
              },
            );
            this.dispatchEvent(again);
          });
        });
      }
    };
  }, fail);
}
const spied = (page: Page) =>
  page.evaluate(() => {
    const { sent, answers } = (window as unknown as SpyWindow).spy;
    return { sent, answers };
  });

async function newLogin(page: Page, title: string, password: string) {
  await toList(page);
  await button(page, 'New item').click();
  await button(page, 'Login').click();
  await page.getByTestId('item-title').fill(title);
  if (password) await page.getByTestId('input-Password').fill(password);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}

const health = (page: Page) => page.getByTestId('health');
const finished = (page: Page) =>
  expect(health(page)).toHaveAttribute('data-running', 'false', { timeout: 30_000 });

test('lists the weak and the repeated passwords, and leaves nothing behind (CRYPTO-INV-035)', async ({
  page,
}) => {
  await spyOnWorker(page);
  const logs: string[] = [];
  page.on('console', (message) => logs.push(message.text()));
  await page.goto('/');
  await createVault(page, PASSWORD);

  // Nothing to check yet, which is not the same as nothing weak.
  await openSettingsPage(page, 'health');
  await expect(page.getByRole('heading', { name: 'Password health', level: 1 })).toBeFocused();
  await expect(health(page)).toContainText('No login with a password');
  await expect(health(page)).not.toContainText('No weak or repeated password');

  await newLogin(page, 'Harbor', STRONG);
  await openSettingsPage(page, 'health');
  await finished(page);
  await expect(health(page)).toContainText('No weak or repeated password');
  await expect(health(page)).toContainText('1 login with a password checked.');
  await audit(page, 'Password health, nothing to fix');

  await newLogin(page, 'Forum', WEAK);
  await newLogin(page, 'Lantern Mail', SHARED);
  await newLogin(page, 'Atlas', SHARED);
  await newLogin(page, 'Bare', '');
  // In the trash, it is neither rated nor counted as a repetition.
  await newLogin(page, 'Gone', STRONG);
  await button(page, 'More actions').click();
  await button(page, 'Move to trash').click();

  // From here on: no request, and only bare passwords to the worker.
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const before = await spied(page);
  await openSettingsPage(page, 'health');
  await finished(page);
  const repeated = page.getByTestId('health-repeated');
  await expect(repeated).toContainText('Same password in 2 logins');
  await expect(repeated.getByRole('listitem')).toHaveCount(2);
  await expect(repeated).toContainText('Atlas');
  await expect(repeated).toContainText('Lantern Mail');
  const weak = page.getByTestId('health-weak');
  await expect(weak.getByRole('listitem')).toHaveCount(1);
  await expect(weak).toContainText('Forum');
  await expect(weak).toContainText('A very common password');
  await expect(page.getByTestId('health-checked')).toHaveText(
    '4 logins with a password checked. The trash is left out.',
  );
  await audit(page, 'Password health, both lists');

  const after = await spied(page);
  expect(after.sent.slice(before.sent.length)).toEqual([SHARED, WEAK, STRONG, SHARED]);
  const answers = after.answers.slice(before.answers.length);
  // The score and a code of a closed list, never a part of a password (D369).
  expect(answers).toEqual([
    { score: 4, reason: null },
    { score: 0, reason: 'common' },
    { score: 4, reason: null },
    { score: 4, reason: null },
  ]);
  expect(requests).toEqual([]);

  // No password in the page, in storage or in the console.
  const html = await page.content();
  for (const secret of [WEAK, STRONG, SHARED]) {
    expect(html).not.toContain(secret);
    expect(logs.join('\n')).not.toContain(secret);
  }
  const stored = await storedPlaintext(page, [WEAK, STRONG, SHARED, 'health']);
  expect(stored.chunks).toBeGreaterThan(0);
  expect(stored.found).toEqual([]);

  // Open leads to the item, whose detail names the other login; the note leads back.
  await button(page, 'Open: Atlas').click();
  await expect(page.getByRole('heading', { name: 'Atlas', level: 1 })).toBeVisible();
  await expect(page.getByTestId('repeated-badge')).toHaveText('Repeated');
  await expect(page.getByTestId('repeated-note')).toContainText('Also used in Lantern Mail.');
  // On a phone the badge stays clear of Show, which stands under it.
  const computer = page.viewportSize();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const badge = await page.getByTestId('repeated-badge').boundingBox();
    const show = await button(page, 'Show').boundingBox();
    if (!badge || !show) throw new Error('the badge or Show has no box');
    expect(badge.y + badge.height, `at ${String(width)} px`).toBeLessThanOrEqual(show.y);
  }
  if (computer) await page.setViewportSize(computer);
  await audit(page, 'A repeated password on the detail');
  await button(page, 'See password health').click();
  await expect(page.getByRole('heading', { name: 'Password health', level: 1 })).toBeFocused();
  await finished(page);

  // A new password for one of them ends the repetition on both.
  await button(page, 'Open: Atlas').click();
  await button(page, 'Edit').click();
  await page.getByTestId('input-Password').fill('Copper-Harvest-3390-Violet-Kite');
  await button(page, 'Save').click();
  await expect(page.getByTestId('repeated-badge')).toHaveCount(0);
  await openSettingsPage(page, 'health');
  await finished(page);
  await expect(repeated).toHaveCount(0);

  // A lock takes the result with the page.
  await lock(page);
  await expect(page.getByTestId('unlock-password')).toBeVisible();
  await expect(health(page)).toHaveCount(0);
  expect(await page.content()).not.toContain('Forum');
});

test('a lock or leaving stops the sending, and a late answer is dropped (D362)', async ({
  page,
}) => {
  await spyOnWorker(page);
  await page.goto('/');
  await createVault(page, PASSWORD);
  await newLogin(page, 'Atlas', WEAK);
  await newLogin(page, 'Forum', STRONG);
  await newLogin(page, 'Harbor', SHARED);
  const sentBefore = (await spied(page)).sent.length;
  const hold = (on: boolean) =>
    page.evaluate((on) => {
      (window as unknown as SpyWindow).spy.hold = on;
    }, on);
  const release = () =>
    page.evaluate(() => {
      for (const go of (window as unknown as SpyWindow).spy.release.splice(0)) go();
    });
  const sent = async () => (await spied(page)).sent.slice(sentBefore);

  await hold(true);
  await openSettingsPage(page, 'health');
  await expect(page.getByTestId('health-progress')).toHaveText('Passwords checked: 0 of 3');
  // Never "none" while the check runs.
  await expect(health(page)).not.toContainText('No weak or repeated password');
  await audit(page, 'Password health, checking');
  await expect.poll(sent).toEqual([WEAK]);

  // Leaving: the answer comes back to nobody.
  await backButton(page).click();
  await release();
  expect(await sent()).toEqual([WEAK]);

  // Locking, with the answer still out.
  await openSettingsPage(page, 'health');
  await expect.poll(sent).toEqual([WEAK, WEAK]);
  await lock(page);
  await expect(page.getByTestId('unlock-password')).toBeVisible();
  await release();
  expect(await sent()).toEqual([WEAK, WEAK]);

  // The worker lives on, so the check runs again after an unlock, with no code to load.
  await hold(false);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.getByTestId('unlock-password').fill(PASSWORD);
  await button(page, 'Unlock').click();
  await expect(page.getByTestId('lock-state')).toHaveText('Unlocked', { timeout: 30_000 });
  await openSettingsPage(page, 'health');
  await finished(page);
  await expect(page.getByTestId('health-weak')).toContainText('Atlas');
  expect(requests).toEqual([]);
});

test('says so when the passwords could not be checked, and never that none is weak (D362)', async ({
  page,
}) => {
  await spyOnWorker(page, true);
  await page.goto('/');
  // The app still starts.
  await createVault(page, PASSWORD);
  await newLogin(page, 'Atlas', SHARED);
  await newLogin(page, 'Lantern Mail', SHARED);
  await openSettingsPage(page, 'health');
  await expect(page.getByTestId('health-failed')).toContainText(
    'The passwords could not be checked for weakness',
  );
  // The repeated ones are found without the worker.
  await expect(page.getByTestId('health-repeated')).toContainText('Atlas');
  await expect(health(page)).not.toContainText('No weak or repeated password');
  await expect(page.getByTestId('health-checked')).toHaveCount(0);
  await audit(page, 'Password health, not checked');
});

test('fits every width in both languages (D361)', async ({ page }) => {
  await page.goto('/');
  await createVault(page, PASSWORD);
  const long = 'A login with quite a long title for a narrow phone screen';
  await newLogin(page, long, WEAK);
  await newLogin(page, 'Atlas', WEAK);
  const fits = async (label: string) => {
    for (const width of [360, 800, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      // Polled: the layout follows the width a render later.
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          { message: `${label} at ${String(width)}` },
        )
        .toBeLessThanOrEqual(0);
      await audit(page, `${label}, ${String(width)}`);
    }
  };
  await openSettingsPage(page, 'health');
  await finished(page);
  await fits('Password health, en');
  await openSettingsPage(page, 'language');
  await page.getByRole('combobox').selectOption('pt-BR');
  await button(page, 'Voltar para Configurações').click();
  await page.getByTestId('settings-health').click();
  await finished(page);
  await expect(page.getByTestId('health-weak')).toContainText('Fáceis de adivinhar.');
  await expect(page.getByTestId('health-weak')).toContainText('Senha muito usada');
  await fits('Password health, pt-BR');
  await button(page, 'Abrir: Atlas').first().click();
  await expect(page.getByTestId('repeated-note')).toContainText('Também usada em');
  await fits('Repeated password, pt-BR');
});
