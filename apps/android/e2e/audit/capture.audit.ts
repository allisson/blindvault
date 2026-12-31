// The Android app's screen audit (D320), as the web's (D318) and the extension's (D319): the screens
// only the app has (biometric unlock set up and used, the provider window locked, creating,
// replacing, signing in and filling a password, About and This device) and a sample of the web's
// screens at the A54's 384 px with the system font at 115 % (start, creation, the vault, an item
// and its editor, Devices, Settings, Locking, Backup, Import), in English and Portuguese, in the
// system's light and dark themes, on the Samsung A54 over ADB with the debug build. Each state is
// captured with axe and the DOM checks of the web's audit into apps/android/audit-results/, beside
// the prototype's artboard by sheets.audit.ts. A finger is needed for the biometric prompt and in
// Chrome, which starts each provider request: a notification on the phone says what to do, and the
// capture waits for it. A state that cannot be reached is a line of skips.jsonl, with why.
// `pnpm --filter @blindvault/android audit:capture`, with the A54 connected, outside the test run.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { type Locator, type Page, chromium, expect, test } from '@playwright/test';

import { type Violation, domChecks } from '../../../web/e2e/audit/lib/audit';
import { L, setLanguage, variants } from '../../../web/e2e/audit/lib/i18n';
import { backButton } from '../../../web/e2e/audit/lib/ui';
import { TAGS } from '../../../web/e2e/axe';
import { createVault } from '../../../web/e2e/create';
import { RELAY, list, newLogin, nostrRelay, pair, turnOn } from '../../../web/e2e/relay';
import { PAIRING_URL } from '../../../web/playwright.config';
import {
  click,
  closeTab,
  openTab,
  reload,
  setBody,
  tapAutofill,
  tapSheet,
  type,
} from './lib/chrome';
import { Device, adb, freshStart, launch, notify, prepare, restore, setTheme } from './lib/device';
import {
  APK,
  DEBUG,
  FILL_PASSWORD,
  FILL_SITE,
  FILL_USER,
  OUT,
  PASSWORD,
  RUNS,
  type Run,
  THEMES,
} from './lib/env';

const LANGUAGE_KEY = 'blindvault.language';
/** The extension's unpacked Chrome package, as its own e2e loads it. */
const EXTENSION = fileURLToPath(new URL('../../../extension/dist/chrome', import.meta.url));
/** How long the capture waits for a step the owner takes on the phone; saving asks for none. */
const OWNER = process.env.AUDIT_ONLY === 'save' ? 120_000 : 600_000;

/** axe-core's source, from the package the web's audit already uses. */
function axeSource(): string {
  const web = createRequire(new URL('../../../web/e2e/axe.ts', import.meta.url));
  const axe = createRequire(web.resolve('@axe-core/playwright')).resolve('axe-core/axe.min.js');
  return readFileSync(axe, 'utf8');
}
const AXE = axeSource();

interface AxeResult {
  readonly violations: readonly {
    readonly id: string;
    readonly impact?: string | null;
    readonly nodes: readonly { readonly target: readonly string[] }[];
  }[];
}

/**
 * axe's violations on `page`, run in the page: AxeBuilder opens a page of its own, which a WebView
 * refuses (`Target.createTarget`).
 */
async function violations(page: Page): Promise<Violation[]> {
  try {
    if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
    return await page.evaluate(async (tags) => {
      const axe = (window as unknown as { axe: { run: (...a: unknown[]) => Promise<AxeResult> } })
        .axe;
      const result = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
      return result.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target.join(' ')),
      }));
    }, TAGS);
  } catch (error) {
    return [{ id: 'axe-failed', impact: null, targets: [String(error).split('\n')[0] ?? ''] }];
  }
}

function append(file: string, entry: object): void {
  mkdirSync(OUT, { recursive: true });
  appendFileSync(`${OUT}${file}`, `${JSON.stringify(entry)}\n`);
}

class Capture {
  private snapped = new Set<string>();
  run: Run = RUNS[0] ?? { name: 'a54-en', language: 'en' };

  constructor(readonly device: Device) {}

  use(run: Run): void {
    this.run = run;
    this.snapped = new Set();
    setLanguage(run.language);
  }

  /**
   * The state's two PNGs, axe in each theme and the DOM checks, as one line of checks.jsonl. A toast
   * comes out squeezed in the PNG alone: on the A54's screen its text is normal, and the DOM has its
   * full width (D365).
   */
  async snap(page: Page, state: string, artboard?: string): Promise<void> {
    const dir = `${OUT}${this.run.name}/`;
    mkdirSync(dir, { recursive: true });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const axe: Record<string, Violation[]> = {};
    let checks: object = {};
    // Dark first, so the phone is left light.
    for (const theme of [...THEMES].reverse()) {
      await setTheme(page, theme);
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `${dir}${state}-${theme}.png`,
        scale: 'css',
        animations: 'disabled',
      });
      axe[theme] = await violations(page);
      if (theme === 'light') checks = await page.evaluate(domChecks);
    }
    append('checks.jsonl', {
      run: this.run.name,
      state,
      artboard: artboard ?? null,
      axe,
      ...checks,
    });
    this.snapped.add(state);
  }

  /** Runs a part that captures `states`; a failure skips those it did not capture, with why. */
  async part(states: readonly string[], fn: () => Promise<void>): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch (error) {
      const message = stripVTControlCharacters(
        error instanceof Error ? error.message : String(error),
      );
      const reason = message
        .split('\n')
        .filter((line) => line.trim() !== '')
        .slice(0, 3)
        .join(' | ')
        .slice(0, 400);
      for (const state of states) {
        if (!this.snapped.has(state)) append('skips.jsonl', { run: this.run.name, state, reason });
      }
      if (process.env.AUDIT_DEBUG) {
        mkdirSync(DEBUG, { recursive: true });
        for (const [index, page] of this.device.pages().entries()) {
          await page
            .screenshot({
              path: `${DEBUG}${this.run.name}-${states[0] ?? 'part'}-${String(index)}.png`,
            })
            .catch(() => undefined);
        }
      }
      return false;
    }
  }
}

const button = (scope: Page | Locator, en: string): Locator =>
  scope.getByRole('button', { name: L(en), exact: true }).first();

/** A field of the item editor, by its label in the run's language. */
const field = (page: Page, en: string): Locator =>
  page.locator(
    variants(en)
      .map((label) => `[data-testid="input-${label}"]`)
      .join(', '),
  );

/** A tab of the phone's bottom bar (D316). */
async function tab(page: Page, en: 'Items' | 'Devices' | 'Settings'): Promise<void> {
  const back = backButton(page);
  while (await back.isVisible()) await back.click();
  await button(page.getByRole('contentinfo'), en).click();
}

async function settingsPage(page: Page, name: string): Promise<void> {
  await tab(page, 'Settings');
  await page.getByTestId(`settings-${name}`).click();
  await page.waitForTimeout(400);
}

/** The main window unlocked with the password, taking the vault back from the provider window. */
async function unlock(page: Page): Promise<void> {
  // The bottom bar, in whatever language the app is in.
  const items = page.getByRole('contentinfo');
  const password = page.getByTestId('unlock-password');
  if (!(await items.or(password).first().isVisible())) {
    await page.reload();
  }
  await items.or(password).first().waitFor();
  if (await password.isVisible()) {
    await password.fill(PASSWORD);
    await password.press('Enter');
  }
  await items.waitFor({ timeout: 60_000 });
}

async function create(c: Capture, page: Page): Promise<void> {
  await button(page, 'Create a new vault').waitFor();
  await c.snap(page, 'start', 'phase-11/Main');
  await button(page, 'Create a new vault').click();
  await page.getByTestId('recovery-phrase').waitFor();
  await c.snap(page, 'create-phrase', 'Criar-1');
  const words = await page.evaluate(() =>
    Array.from(
      { length: 24 },
      (_, i) =>
        document.querySelector(`[data-testid="phrase-word-${String(i + 1)}"]`)?.textContent ?? '',
    ),
  );
  await button(page, 'I wrote them down').click();
  const fields = page.locator('[data-testid^="confirm-word-"]');
  await fields.first().waitFor();
  await c.snap(page, 'create-confirm', 'Criar-2');
  for (const input of await fields.all()) {
    const n = Number((await input.getAttribute('data-testid'))?.replace('confirm-word-', ''));
    await input.fill(words[n - 1] ?? '');
  }
  await button(page, 'Confirm').click();
  await page.getByTestId('new-password').waitFor();
  await c.snap(page, 'create-password', 'Criar-3');
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(PASSWORD);
  await button(page, 'Create vault').click();
  await button(page, 'Open the vault').waitFor({ timeout: 90_000 });
  await c.snap(page, 'ready', 'Criar-pronto');
  await button(page, 'Open the vault').click();
  await page.getByTestId('ready').waitFor({ state: 'detached' });
}

/** The vault's screens a single A54 reaches, in the run's language. */
async function vault(c: Capture, page: Page, english: boolean): Promise<void> {
  await c.part(['locking'], async () => {
    await settingsPage(page, 'locking');
    // An hour of inactivity, so the vault waits for the owner's steps.
    await page.getByTestId('autoLockMinutes').fill('60');
    await button(page, 'Save').click();
    await page.getByText(L('Saved.'), { exact: true }).waitFor();
    await c.snap(page, 'locking', 'Bloqueio');
  });

  await c.part(['editor', 'item'], async () => {
    await tab(page, 'Items');
    if (english) {
      await button(page, 'New item').click();
      await button(page, 'Login').click();
      await page.getByTestId('item-title').fill('The Internet');
      await field(page, 'Username').fill(FILL_USER);
      await field(page, 'Password').fill(FILL_PASSWORD);
      await field(page, 'Website').fill(FILL_SITE);
      await c.snap(page, 'editor', 'Editor');
      await button(page, 'Save').click();
      await page.getByRole('heading', { name: 'The Internet', exact: true }).waitFor();
      await c.snap(page, 'item', 'Item-celular');
    } else {
      await page.getByText('The Internet', { exact: true }).first().click();
      await page.getByRole('heading', { name: 'The Internet', exact: true }).waitFor();
      await c.snap(page, 'item', 'Item-celular');
      await button(page, 'Edit').click();
      await page.getByTestId('item-title').waitFor();
      await c.snap(page, 'editor', 'Editor');
      await button(page, 'Cancel').click();
    }
  });

  await c.part(['vault'], async () => {
    await tab(page, 'Items');
    await page.waitForTimeout(400);
    await c.snap(page, 'vault', 'Cofre-celular');
  });

  await c.part(['devices'], async () => {
    await tab(page, 'Devices');
    await page.getByTestId('devices').waitFor();
    await c.snap(page, 'devices', 'Aparelhos-celular');
  });

  await c.part(['settings'], async () => {
    await tab(page, 'Settings');
    await page.getByTestId('settings-appearance').waitFor();
    await c.snap(page, 'settings', 'Configuracoes-celular');
  });

  const pages = [
    ['storage', 'this-device', 'Este-aparelho'],
    ['about', 'about', 'Android-sobre'],
    ['backup', 'backup', 'Backup'],
    ['import', 'import', 'Importar-formato'],
  ] as const;
  for (const [name, state, artboard] of pages) {
    await c.part([state], async () => {
      await settingsPage(page, name);
      await c.snap(page, state, artboard);
    });
  }
}

/**
 * The screens of Phase 13 (D361) on the vault of `create`: favorites and the order of the list,
 * Recovery, Password health, Settings and Devices, each long one also at its end.
 */
async function everyday(c: Capture, page: Page, english: boolean): Promise<void> {
  const whole = async (state: string, artboard?: string) => {
    await c.snap(page, state, artboard);
    await page.getByTestId('scroller').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await c.snap(page, `${state}-end`);
  };
  const open = async (title: string) => {
    await tab(page, 'Items');
    await page.getByTestId('row-title').filter({ hasText: title }).first().click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
  };

  if (english) {
    for (const [title, password] of [
      ['Harbor Credit Union', 'Tulip-Orbit-5528-Granite'],
      ['Lantern Mail', 'Tulip-Orbit-5528-Granite'],
      ['Corner Forum', 'password1'],
    ] as const) {
      await tab(page, 'Items');
      await button(page, 'New item').click();
      await button(page, 'Login').click();
      await page.getByTestId('item-title').fill(title);
      await field(page, 'Username').fill('ana.lima');
      await field(page, 'Password').fill(password);
      await button(page, 'Save').click();
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
    }
    await c.part(['favorites-none'], async () => {
      await tab(page, 'Items');
      await page.getByTestId('favorites-pill').click();
      await page.getByText(L('No favorites yet')).waitFor();
      await c.snap(page, 'favorites-none', 'Favoritos-vazio');
      await button(page, 'Show all items').click();
    });
    await open('Harbor Credit Union');
    await button(page, 'Favorite').click();
    await page.getByTestId('toast').waitFor();
  }
  await c.part(['item-repeated', 'favorites-list', 'sort-choices'], async () => {
    await open('Harbor Credit Union');
    await page.getByTestId('repeated-note').waitFor();
    await c.snap(page, 'item-repeated', 'Item-favorito');
    await tab(page, 'Items');
    await c.snap(page, 'favorites-list', 'Lista-celular');
    await page.getByTestId('sort-pill').click();
    await page.getByRole('radio', { name: L('Last change') }).waitFor({ state: 'attached' });
    await page.waitForTimeout(400);
    await c.snap(page, 'sort-choices', 'Ordenar');
    await button(page, 'Close').click();
  });
  await c.part(['settings-index', 'settings-index-end'], async () => {
    await tab(page, 'Settings');
    await page.getByTestId('settings-copies').waitFor();
    await whole('settings-index');
  });
  await c.part(['recovery-only-this', 'recovery-only-this-end'], async () => {
    await settingsPage(page, 'copies');
    await whole('recovery-only-this', 'Recuperacao-so-este');
  });
  await c.part(['health-lists', 'health-lists-end'], async () => {
    await settingsPage(page, 'health');
    await page.locator('[data-testid="health"][data-running="false"]').waitFor({ timeout: 60_000 });
    await whole('health-lists', 'Saude-celular');
  });
  await c.part(['devices-alone', 'devices-alone-end'], async () => {
    await tab(page, 'Devices');
    await page.getByTestId('devices').waitFor();
    await whole('devices-alone', 'Aparelhos-um');
  });
}

/** Biometric unlock set up: the owner's finger on the BiometricPrompt. */
async function biometric(c: Capture, page: Page): Promise<void> {
  await c.part(['biometric-setup', 'biometric-on'], async () => {
    await settingsPage(page, 'passkey');
    await page.getByTestId('keystore-password').waitFor();
    await c.snap(page, 'biometric-setup', 'Passkey-desbloqueio');
    await page.getByTestId('keystore-password').fill(PASSWORD);
    await page.getByTestId('keystore-password').press('Enter');
    notify('Toque o sensor de digital para ligar o desbloqueio por biometria.');
    await page
      .getByText(L('Biometric unlock set up.'), { exact: true })
      .waitFor({ timeout: OWNER });
    await c.snap(page, 'biometric-on');
  });
}

/** Locked by its Lock: biometric unlock first, then a wrong password. */
async function locked(c: Capture, page: Page): Promise<void> {
  await c.part(['unlock-biometric', 'unlock-wrong'], async () => {
    await tab(page, 'Items');
    await button(page, 'Lock').click();
    await page.getByTestId('unlock-password').waitFor();
    await c.snap(page, 'unlock-biometric', 'Android-biometria');
    await page.getByTestId('unlock-password').fill('wrong-password-1234');
    await page.getByTestId('unlock-password').press('Enter');
    await page.getByRole('alert').waitFor({ timeout: 60_000 });
    await c.snap(page, 'unlock-wrong', 'Desbloquear-erro');
    await unlock(page);
  });
}

interface Request {
  readonly state: string;
  readonly artboard?: string;
  /** Starts the request in Chrome (chrome.ts). */
  readonly start: () => Promise<void>;
  /** What the owner does when `start` cannot. */
  readonly instruction: string;
  readonly ready: (win: Page) => Locator;
  readonly act: (win: Page) => Promise<void>;
  /** The state of the window found locked, captured before its unlock. */
  readonly unlocked?: string;
}

/**
 * One provider request, started in Chrome: its window unlocked with the password, its screen
 * captured, then `act` answers it.
 */
async function provider(c: Capture, r: Request): Promise<void> {
  await c.part(r.unlocked ? [r.unlocked, r.state] : [r.state], async () => {
    void r.start().catch((error: unknown) => {
      notify(`${r.instruction} (${String(error).split('\n')[0] ?? ''})`);
    });
    const win = await c.device.page('provider.html', OWNER);
    const password = win.getByTestId('unlock-password');
    await password.or(win.getByTestId('provider')).first().waitFor({ timeout: 60_000 });
    if (await password.isVisible()) {
      if (r.unlocked) await c.snap(win, r.unlocked, 'Passkey-bloqueado');
      await password.fill(PASSWORD);
      await password.press('Enter');
    }
    await r.ready(win).waitFor({ timeout: 60_000 });
    await c.snap(win, r.state, r.artboard);
    await r.act(win);
    await win.waitForEvent('close', { timeout: 30_000 }).catch(() => undefined);
  });
}

/** The window's Confirm once armed: it waits a moment before it takes a click (input-delay.ts). */
const armed = (win: Page, id: string): Locator =>
  win.locator(`[data-testid="${id}"]:not(:disabled)`);

/** The sheet's buttons, in the A54's language or in English. */
const CREATE = ['Criar', 'Create'];
const SIGN_IN = ['Entrar', 'Sign in', 'Continuar', 'Continue'];

async function providers(c: Capture): Promise<void> {
  const user = c.run.name;
  const passkeys = await openTab('https://webauthn.io/');
  // A new load before each request: a request left pending or a page without focus refuses one.
  const register = async () => {
    await reload(passkeys);
    await click(passkeys, 'Register', user);
    await tapSheet(CREATE);
  };
  await provider(c, {
    state: 'provider-create',
    artboard: 'Android-provedor',
    start: register,
    instruction: `No Chrome, abra webauthn.io, escreva o nome ${user}, toque em Register e escolha BlindVault.`,
    ready: (win) => armed(win, 'confirm-save'),
    act: (win) => armed(win, 'confirm-save').click(),
    unlocked: 'provider-unlock',
  });
  await provider(c, {
    state: 'provider-replace',
    artboard: 'Passkey-salvar',
    start: register,
    instruction: `No webauthn.io, toque em Register de novo com o nome ${user} e escolha BlindVault.`,
    ready: (win) => armed(win, 'confirm-save'),
    act: (win) => button(win, 'Cancel').click(),
  });
  await provider(c, {
    state: 'provider-get',
    artboard: 'Passkey-entrar',
    start: async () => {
      await reload(passkeys);
      await click(passkeys, 'Authenticate');
      await tapSheet(SIGN_IN);
    },
    instruction: 'No webauthn.io, toque em Authenticate e escolha a passkey do BlindVault.',
    ready: (win) => armed(win, 'confirm-use'),
    act: (win) => armed(win, 'confirm-use').click(),
  });
  await closeTab(passkeys);
  const login = await openTab(`${FILL_SITE}/login`);
  await provider(c, {
    state: 'provider-fill',
    start: () => tapAutofill(login, '#username'),
    instruction:
      'No Chrome, abra the-internet.herokuapp.com/login, toque no campo Username e escolha BlindVault.',
    ready: (win) => win.getByRole('button', { name: new RegExp(FILL_USER) }),
    act: (win) => win.getByRole('button', { name: new RegExp(FILL_USER) }).click(),
  });
  await closeTab(login);
}

/** The forms of the provider window's cards and identities, each with a field that cannot fit. */
const CARD_FORM = `<form><p><input id="at" autocomplete="cc-number" placeholder="Card number"></p>
  <p><input autocomplete="cc-exp" maxlength="4" placeholder="Expiry"></p></form>`;
const IDENTITY_FORM = `<form><p><input id="at" autocomplete="name" placeholder="Name"></p>
  <p><input autocomplete="tel" placeholder="Phone"></p>
  <p><input autocomplete="address-line1" placeholder="Address"></p></form>`;

/**
 * The provider window's cards and identities (android.md §8, D371), each from a tap in Chrome: with
 * none in the vault, then listed, a card asked. Each request ends in Cancel: the theme, changed by
 * the captures, recreates Chrome, which then drops the fill. AUDIT_ONLY=fill, on a new vault, with
 * no step of the owner's.
 */
async function filling(c: Capture, page: Page, english: boolean): Promise<void> {
  const request = (form: string, state: string, ready: (win: Page) => Locator, act = cancel) =>
    c.part([state], async () => {
      const id = await openTab(`${FILL_SITE}/login`);
      try {
        await setBody(id, form);
        await provider(c, {
          state,
          start: () => tapAutofill(id, '#at'),
          instruction: 'No Chrome, toque no primeiro campo e escolha BlindVault.',
          ready,
          act,
        });
      } finally {
        await closeTab(id);
      }
    });
  const cancel = (win: Page) => button(win, 'Cancel').click();
  const add = async (template: string, title: string, fields: Record<string, string>) => {
    await tab(page, 'Items');
    await button(page, 'New item').click();
    await button(page, template).click();
    await page.getByTestId('item-title').fill(title);
    for (const [name, value] of Object.entries(fields)) await field(page, name).fill(value);
    await button(page, 'Save').click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
  };

  if (english) {
    await request(CARD_FORM, 'provider-cards-none', (win) =>
      win.getByText(L('No card in the vault can fill this form.')),
    );
    await request(IDENTITY_FORM, 'provider-identities-none', (win) =>
      win.getByText(L('No identity in the vault can fill this form.')),
    );
    launch();
    await unlock(page);
    await add('Payment card', 'Everyday Visa', {
      'Card number': '4242 4242 4242 4242',
      Expiry: '2028-08',
    });
    await add('Payment card', 'Joint account card for groceries and the school', {
      'Card number': '5555 5555 5555 4444',
    });
    await add('Identity', 'Personal', {
      'First name': 'Ana',
      'Last name': 'Lima',
      Phone: '+55 11 91234-5678',
      Address: 'Rua A, 1\nSão Paulo',
    });
    await add('Identity', 'Work', { 'First name': 'Ana', 'Last name': 'Lima' });
  }
  const visa = (win: Page) => win.getByRole('button', { name: /Everyday Visa/ });
  await request(CARD_FORM, 'provider-cards', visa, async (win) => {
    await visa(win).click();
    await win.getByTestId('provider-card').waitFor();
    await c.snap(win, 'provider-card-ask');
    await cancel(win);
  });
  await request(IDENTITY_FORM, 'provider-identities', (win) =>
    win.getByRole('button', { name: /Personal/ }),
  );
}

/**
 * Forms whose button takes them away with no navigation, after a request that carries nothing typed:
 * Chrome takes a form that leaves with no request as not sent, and Android does not ask.
 */
const SENT = `<p><button type="button" onclick="fetch('/login').then(() => {
  document.body.textContent = 'Welcome'; })">Send</button></p>`;
const SIGN_IN_FORM = `<form><p><input id="user" autocomplete="username" placeholder="User"></p>
  <p><input id="pass" type="password" placeholder="Password"></p>${SENT}</form>`;
const CHANGE_FORM = `<form><p><input id="old" type="password" placeholder="Old"></p>
  <p><input id="new" type="password" placeholder="New"></p>${SENT}</form>`;
/** Android's own question, in the A54's language or in English. */
const SAVE = ['Salvar', 'Save', 'Atualizar', 'Update'];

/**
 * Saving a typed login (android.md §8, D372, D375), each from a form sent in Chrome: a new one, a
 * changed password, one already saved, and passwords with no telling the new one. AUDIT_ONLY=save,
 * on a new vault, with no step of the owner's.
 */
async function saving(c: Capture): Promise<void> {
  const user = c.run.name;
  const send = (
    state: string,
    form: string,
    values: Readonly<Record<string, string>>,
    ready: (win: Page) => Locator,
    act: (win: Page) => Promise<void>,
  ) =>
    c.part([state], async () => {
      const id = await openTab(`${FILL_SITE}/login`);
      try {
        await setBody(id, form);
        await provider(c, {
          state,
          start: async () => {
            await type(id, values);
            await click(id, 'Send');
            await tapSheet(SAVE);
          },
          instruction: 'No Chrome, preencha o formulário, toque em Send e aceite salvar.',
          ready,
          act,
        });
      } finally {
        await closeTab(id);
      }
    });
  const save = (win: Page) => win.locator('button:not(:disabled)', { hasText: L('Save') }).first();
  const leave = (en: string) => (win: Page) => button(win, en).click();
  const why = (win: Page) => win.getByTestId('provider-not-saved');
  await send(
    'provider-save-new',
    SIGN_IN_FORM,
    { '#user': user, '#pass': 'Willow-7731' },
    save,
    async (win) => {
      await win.waitForTimeout(1000);
      await save(win).click();
    },
  );
  await send(
    'provider-save-update',
    SIGN_IN_FORM,
    { '#user': user, '#pass': 'Basalt-4410' },
    save,
    leave('Not now'),
  );
  await send(
    'provider-save-already',
    SIGN_IN_FORM,
    { '#user': user, '#pass': 'Willow-7731' },
    why,
    leave('Close'),
  );
  await send(
    'provider-save-unclear',
    CHANGE_FORM,
    { '#old': 'Willow-7731', '#new': 'Basalt-4410' },
    why,
    leave('Close'),
  );
}

/**
 * Automatic sync (D355): a PWA in Chromium on this Mac makes the vault and pairs the phone, both
 * reach the Nostr relay the test serves (`routeWebSocket` over the WebView's DevTools), and the
 * phone shows the relay page, the bar, its row and the result. AUDIT_ONLY=relay, with the web's
 * preview at PAIRING_URL (`pnpm --filter @blindvault/web exec playwright test e2e/pairing.spec.ts`
 * starts it, or `pnpm preview --port 4174 --host 127.0.0.1`).
 */
async function relay(c: Capture, device: Device): Promise<void> {
  freshStart();
  const phone = await device.page('index.html');
  const serve = nostrRelay();
  await serve(phone.context());
  await phone.evaluate((key) => {
    localStorage.setItem(key, 'en');
  }, LANGUAGE_KEY);
  await phone.reload();
  // mDNS names would hide the Mac's address from the phone.
  const browser = await chromium.launch({
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  try {
    const mac = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await serve(mac);
    const pwa = await mac.newPage();
    await pwa.goto(PAIRING_URL);
    await createVault(pwa, PASSWORD);
    await pair(pwa, phone, PASSWORD);
    await button(phone, 'Open the vault').click();
    const on = await c.part(
      ['relay-card-off', 'relay-empty', 'relay-refused', 'relay-filled', 'relay-card-on'],
      async () => {
        await tab(phone, 'Devices');
        const card = phone.getByTestId('relay-open');
        await card.scrollIntoViewIfNeeded();
        await c.snap(phone, 'relay-card-off');
        await card.click();
        await phone.getByTestId('relay-switch').waitFor();
        await c.snap(phone, 'relay-empty');
        await phone.getByTestId('relay-nostr').fill('ws://relay.test/');
        await phone.getByTestId('relay-switch').check();
        await phone.getByTestId('relay-save').click();
        await phone.locator('[data-testid="relay-nostr"][aria-invalid="true"]').waitFor();
        await c.snap(phone, 'relay-refused');
        await phone.getByTestId('relay-nostr').fill(RELAY);
        // The keyboard would take half the screen.
        await phone.getByTestId('relay-nostr').blur();
        await phone.waitForTimeout(600);
        await c.snap(phone, 'relay-filled');
        await phone.getByTestId('relay-save').click();
        await phone.locator('[data-testid="relay-open"][data-state="on"]').waitFor();
        await phone.getByTestId('relay-open').scrollIntoViewIfNeeded();
        await c.snap(phone, 'relay-card-on');
      },
    );
    if (!on) return;
    await c.part(['auto-live', 'auto-devices', 'auto-ended'], async () => {
      await turnOn(pwa);
      // A notice takes the phone's status line before the live sync (D316): a vault just joined
      // has "A backup is due", so the session is awaited on its row, and the list shows the line.
      await tab(phone, 'Devices');
      await phone.getByTestId('device-sync-state').waitFor({ timeout: 120_000 });
      await tab(phone, 'Items');
      await phone.getByTestId('scroller').evaluate((el) => {
        el.scrollTop = 0;
      });
      await c.snap(phone, 'auto-live');
      await newLogin(pwa, 'Made on the Mac');
      await tab(phone, 'Devices');
      const result = phone.getByTestId('mesh-result');
      await result.waitFor({ timeout: 120_000 });
      await result.scrollIntoViewIfNeeded();
      await c.snap(phone, 'auto-devices');
      await phone.getByTestId('device-end').click();
      await phone.getByTestId('device-sync-state').waitFor({ state: 'detached', timeout: 30_000 });
      await result.scrollIntoViewIfNeeded();
      await c.snap(phone, 'auto-ended');
    });
  } finally {
    await browser.close();
  }
}

/**
 * Automatic sync across the three installations (D349, Automatic Sync Gate): a PWA in Chromium on
 * this Mac makes the vault and pairs the phone and the extension (the unpacked Chrome package, in a
 * profile of its own), the three turn the relay on, and an item made on each reaches the other two
 * with no code exchanged. AUDIT_ONLY=mesh, with the web's preview at PAIRING_URL and the extension
 * built (`pnpm --filter @blindvault/extension build`).
 */
async function mesh(device: Device): Promise<void> {
  freshStart();
  const phone = await device.page('index.html');
  const serve = nostrRelay();
  await serve(phone.context());
  await phone.evaluate((key) => {
    localStorage.setItem(key, 'en');
  }, LANGUAGE_KEY);
  await phone.reload();
  // mDNS names would hide the Mac's address from the phone.
  const args = ['--disable-features=WebRtcHideLocalIpsWithMdns'];
  const browser = await chromium.launch({ args });
  const extension = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, ...args],
  });
  try {
    const mac = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await serve(mac);
    await serve(extension);
    const pwa = await mac.newPage();
    await pwa.goto(PAIRING_URL);
    const worker = extension.serviceWorkers()[0] ?? (await extension.waitForEvent('serviceworker'));
    const host = await extension.newPage();
    await host.goto(`chrome-extension://${new URL(worker.url()).host}/index.html`);

    await createVault(pwa, PASSWORD);
    await pair(pwa, phone, PASSWORD);
    await pair(pwa, host, PASSWORD);
    const devices = { pwa, phone, extension: host };
    for (const page of Object.values(devices)) await turnOn(page);
    for (const [name, page] of Object.entries(devices)) await newLogin(page, `Made on ${name}`);
    for (const page of Object.values(devices)) {
      await list(page);
      for (const name of Object.keys(devices)) {
        await expect(
          page.getByTestId('row-title').filter({ hasText: new RegExp(`^Made on ${name}$`) }),
        ).toBeVisible({ timeout: 180_000 });
      }
    }
  } finally {
    await extension.close();
    await browser.close();
  }
}

async function capture(device: Device): Promise<void> {
  const c = new Capture(device);
  const [en, pt] = RUNS;
  if (!en || !pt) return;

  if (process.env.AUDIT_ONLY === 'relay') {
    c.use(en);
    await relay(c, device);
    return;
  }
  if (process.env.AUDIT_ONLY === 'mesh') {
    await mesh(device);
    return;
  }

  // AUDIT_ONLY=everyday: Phase 13's screens alone, on a new vault, with no step of the owner's.
  if (process.env.AUDIT_ONLY === 'everyday') {
    c.use(en);
    freshStart();
    const page = await device.page('index.html');
    await page.evaluate((key) => {
      localStorage.setItem(key, 'en');
    }, LANGUAGE_KEY);
    await page.reload();
    await create(c, page);
    await everyday(c, page, true);
    await settingsPage(page, 'language');
    await page.locator('select').selectOption('pt-BR');
    c.use(pt);
    await everyday(c, page, false);
    return;
  }

  const only = process.env.AUDIT_ONLY;
  if (only === 'fill' || only === 'save') {
    const run = (page: Page, english: boolean) =>
      only === 'save' ? saving(c) : filling(c, page, english);
    c.use(en);
    freshStart();
    const page = await device.page('index.html');
    await page.evaluate((key) => {
      localStorage.setItem(key, 'en');
    }, LANGUAGE_KEY);
    await page.reload();
    await create(c, page);
    await run(page, true);
    launch();
    await unlock(page);
    await settingsPage(page, 'language');
    await page.locator('select').selectOption('pt-BR');
    c.use(pt);
    await run(page, false);
    return;
  }

  // AUDIT_ONLY=pt: the Portuguese run alone, on the vault an English run left on the phone.
  if (process.env.AUDIT_ONLY !== 'pt') {
    // English: a new vault, its screens, biometric unlock, the lock, the provider window.
    c.use(en);
    freshStart();
    const first = await device.page('index.html');
    await first.evaluate((key) => {
      localStorage.setItem(key, 'en');
    }, LANGUAGE_KEY);
    await first.reload();
    const made = await c.part(
      ['start', 'create-phrase', 'create-confirm', 'create-password', 'ready'],
      () => create(c, first),
    );
    if (!made) return;
    await vault(c, first, true);
    await biometric(c, first);
    await locked(c, first);
    await providers(c);
  }

  // Portuguese: the same vault, unlocked in English then switched in Settings; biometric unlock is
  // still on.
  launch();
  let app = await device.page('index.html');
  const switched = await c.part(['vault'], async () => {
    // The names the steps look for are the app's language: English unless a run left it in Portuguese.
    const left = await app.evaluate((key) => localStorage.getItem(key), LANGUAGE_KEY);
    setLanguage(left === 'pt-BR' ? 'pt-BR' : 'en');
    await unlock(app);
    await settingsPage(app, 'language');
    await app.locator('select').selectOption('pt-BR');
    c.use(pt);
    await backButton(app).waitFor();
  });
  c.use(pt);
  if (!switched) return;
  await vault(c, app, false);
  await c.part(['biometric-on'], async () => {
    await settingsPage(app, 'passkey');
    await c.snap(app, 'biometric-on');
  });
  await locked(c, app);
  await providers(c);
  launch();
  app = await device.page('index.html');
  await c.part(['biometric-setup'], async () => {
    await unlock(app);
    await settingsPage(app, 'passkey');
    await button(app, 'Remove biometric unlock').click();
    await app.getByTestId('keystore-password').waitFor();
    await c.snap(app, 'biometric-setup', 'Passkey-desbloqueio');
  });

  // Portuguese creation, from a new start.
  freshStart();
  app = await device.page('index.html');
  await app.evaluate((key) => {
    localStorage.setItem(key, 'pt-BR');
  }, LANGUAGE_KEY);
  await app.reload();
  await c.part(['start', 'create-phrase', 'create-confirm', 'create-password', 'ready'], () =>
    create(c, app),
  );
}

test('captures the Android app’s screens on the A54', async () => {
  if (!existsSync(APK)) throw new Error(`no ${APK}: run assembleDebug first`);
  adb('install', '-r', APK);
  const saved = prepare();
  const device = new Device();
  try {
    await capture(device);
  } finally {
    await device.close();
    restore(saved);
    notify('Captura terminada: o tema, o autofill e o provedor voltaram ao que eram.');
  }
});
