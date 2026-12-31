// The extension's screen audit (D319), as the web's (D318): every screen of the extension's own,
// the popup at its 380 px, the passkey window at its 420 × 640 and the session host's screens that
// only the extension has, in English and Portuguese, in the light and dark themes, in Chrome
// (Playwright) and in Firefox (Marionette, see firefox.ts). The web's screens the session host also
// shows are D318's. Each state is captured with axe and the DOM checks of the web's audit into
// apps/extension/audit-results/, beside the prototype's artboard by sheets.audit.ts. A state a run
// cannot reach is a line of skips.jsonl, with why; nothing here asserts what a screen looks like.
// `pnpm --filter @blindvault/extension audit:capture`, outside the test run. AUDIT_ONLY=fill takes
// the popup's cards and identities (D371) alone, and AUDIT_ONLY=save the saving of logins (D372).

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { test } from '@playwright/test';

import { setLanguage } from '../../../web/e2e/audit/lib/i18n';
import { chrome } from './lib/chrome';
import {
  type Driver,
  type Tab,
  append,
  back,
  button,
  pause,
  text,
  tid,
  until,
  waitFor,
  waitGone,
} from './lib/driver';
import { firefox } from './lib/firefox';
import {
  CONFIRM,
  DEBUG,
  HOST,
  OUT,
  POPUP,
  RUNS,
  type Run,
  SECRET,
  type Size,
  THEMES,
} from './lib/env';
import { type Site, serveSite } from './lib/site';
import { createVault, newItem, newLogin } from './lib/vault';

test.setTimeout(900_000);

const STORAGE_KEY = 'blindvault.extension.confirmed';

class Capture {
  private readonly snapped = new Set<string>();
  private readonly tabs: Tab[] = [];

  constructor(
    readonly d: Driver,
    readonly run: Run,
  ) {}

  track(tab: Tab): Tab {
    this.tabs.push(tab);
    return tab;
  }

  /** The state's two PNGs, axe in each theme and the DOM checks, as one line of checks.jsonl. */
  async snap(tab: Tab, state: string, size: Size, artboard?: string): Promise<void> {
    const dir = `${OUT}${this.run.name}/`;
    mkdirSync(dir, { recursive: true });
    const axe: Record<string, unknown> = {};
    let checks: object = {};
    // Dark first, so the tab is left light.
    for (const theme of [...THEMES].reverse()) {
      const shot = await this.d.shoot(
        tab,
        size,
        theme,
        `${dir}${state}-${theme}.png`,
        theme === 'light',
      );
      axe[theme] = shot.violations;
      if (shot.checks) checks = shot.checks;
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
        for (const [index, tab] of this.tabs.entries()) {
          await this.d.debug(
            tab,
            `${DEBUG}${this.run.name}-${states[0] ?? 'part'}-${String(index)}.png`,
          );
        }
      }
      return false;
    }
  }
}

/** The window's Confirm once armed: it waits a moment before it takes a click (input-delay.ts). */
const armed = (id: string): string => `${tid(id)}:not(:disabled)`;

/** Asks the site's page for a WebAuthn call (site.ts). */
function ask(kind: string): void {
  window.postMessage({ audit: kind }, '*');
}

/** How the site's last call ended. */
function result(): string | undefined {
  return document.documentElement.dataset.result;
}

/** The popup over pages that declare a card's or an identity's fields (extension.md §6.4, D371). */
async function filling(c: Capture, site: Site, host: Tab): Promise<void> {
  const { d } = c;
  const over = async (path: string) => {
    const page = c.track(await d.open(`${site.origin}${path}`));
    return { page, popup: c.track(await d.openBehind(d.page('popup.html'), page)) };
  };
  const ready = await c.part(['popup-cards', 'popup-identities', 'popup-checkout'], async () => {
    await newItem(d, host, 'Payment card', 'Everyday Visa', {
      Cardholder: 'ANA LIMA',
      'Card number': '4242 4242 4242 4242',
      Expiry: '2028-08',
      'Security code': '012',
    });
    await newItem(d, host, 'Payment card', 'Joint account card for groceries and the school', {
      'Card number': '5555 5555 5555 4444',
    });
    await newItem(d, host, 'Identity', 'Personal', {
      'First name': 'Ana',
      'Last name': 'Lima',
      Email: 'ana@example.com',
      Phone: '+55 11 91234-5678',
      'Date of birth': '1990-05-17',
      Address: 'Rua A, 1, São Paulo',
    });
    await d.click(host, button('All items'));
  });
  if (!ready) return;
  await c.part(['popup-cards', 'popup-card-ask', 'popup-card-left'], async () => {
    const { page, popup } = await over('/pay');
    await waitFor(d, popup, tid('popup-cards'));
    await c.snap(popup, 'popup-cards', POPUP);
    await d.click(popup, `${tid('popup-cards')} li:first-child [data-card]`);
    await waitFor(d, popup, tid('popup-card-ask'));
    await c.snap(popup, 'popup-card-ask', POPUP);
    await d.click(popup, button('Fill', 'popup-card-ask'));
    await waitFor(d, popup, '[role="note"]');
    await c.snap(popup, 'popup-card-left', POPUP);
    await d.close(popup);
    await d.close(page);
  });
  await c.part(['popup-identities'], async () => {
    const { page, popup } = await over('/sign-up');
    await waitFor(d, popup, tid('popup-identities'));
    await c.snap(popup, 'popup-identities', POPUP);
    await d.close(popup);
    await d.close(page);
  });
  await c.part(['popup-checkout', 'popup-search-all'], async () => {
    const { page, popup } = await over('/checkout');
    await waitFor(d, popup, tid('popup-identities'));
    await c.snap(popup, 'popup-checkout', POPUP);
    await d.fill(popup, 'input[type="search"]', 'a');
    await pause(300);
    await c.snap(popup, 'popup-search-all', POPUP);
    await d.close(popup);
    await d.close(page);
  });
}

/** Saving a typed login: from the popup, offered by itself, and its settings (extension.md §6.5). */
async function saving(c: Capture, site: Site, host: Tab): Promise<void> {
  const { d } = c;
  const typed = 'Willow-Ember-7731-Basalt';
  const save = `${tid('popup-save')} button:not(:disabled)`;
  const over = async (path: string, fields: Readonly<Record<string, string>>) => {
    const page = c.track(await d.open(`${site.origin}${path}`));
    for (const [name, value] of Object.entries(fields))
      await d.fill(page, `input[name="${name}"]`, value);
    return page;
  };
  const popupOver = async (page: Tab) => c.track(await d.openBehind(d.page('popup.html'), page));
  const settings = async () => {
    await d.click(host, button('Settings'));
    await d.click(host, tid('settings-saveLogins'));
    await waitFor(d, host, tid('save-logins-switch'));
  };

  await c.part(['popup-save-link', 'popup-save-update', 'popup-save-shown'], async () => {
    const page = await over('/login', { email: 'ana.lima', pass: typed });
    const popup = await popupOver(page);
    await waitFor(d, popup, button('Save this login'));
    await c.snap(popup, 'popup-save-link', POPUP);
    await d.click(popup, button('Save this login'));
    await waitFor(d, popup, save);
    await c.snap(popup, 'popup-save-update', POPUP);
    await d.click(popup, button('Show password'));
    await waitFor(d, popup, text(typed));
    await c.snap(popup, 'popup-save-shown', POPUP);
    await d.close(popup);
    await d.close(page);
  });
  await c.part(['popup-save-new', 'popup-saved', 'popup-save-already'], async () => {
    const page = await over('/login', { email: 'ana.lima+household@example.com', pass: typed });
    const popup = await popupOver(page);
    await waitFor(d, popup, button('Save this login'));
    await d.click(popup, button('Save this login'));
    await waitFor(d, popup, tid('popup-save'));
    await c.snap(popup, 'popup-save-new', POPUP);
    // Save takes no click at first (input-delay.ts).
    await pause(1000);
    await d.click(popup, button('Save', 'popup-save'));
    await waitFor(d, popup, tid('toast'));
    await c.snap(popup, 'popup-saved', POPUP);
    await d.close(popup);
    const again = await popupOver(page);
    await waitFor(d, again, button('Save this login'));
    await d.click(again, button('Save this login'));
    await waitFor(d, again, text('This login is already in the vault.'));
    await c.snap(again, 'popup-save-already', POPUP);
    await d.close(again);
    await d.close(page);
  });
  await c.part(['popup-save-choose'], async () => {
    const page = await over('/login', { pass: typed.toLowerCase() });
    const popup = await popupOver(page);
    await waitFor(d, popup, button('Save this login'));
    await d.click(popup, button('Save this login'));
    await waitFor(d, popup, tid('popup-save'));
    await c.snap(popup, 'popup-save-choose', POPUP);
    await d.close(popup);
    await d.close(page);
  });
  await c.part(['popup-save-unclear'], async () => {
    const page = await over('/change', { old: SECRET, new: typed });
    const popup = await popupOver(page);
    await waitFor(d, popup, button('Save this login'));
    await d.click(popup, button('Save this login'));
    await waitFor(
      d,
      popup,
      text('This page has several passwords, and it is not clear which one is the new one.'),
    );
    await c.snap(popup, 'popup-save-unclear', POPUP);
    await d.close(popup);
    await d.close(page);
  });
  await c.part(['host-save', 'host-save-on', 'popup-save-offer', 'host-save-refused'], async () => {
    await settings();
    await c.snap(host, 'host-save', HOST);
    await d.click(host, tid('save-logins-switch'));
    await waitFor(d, host, `${tid('save-logins-switch')}:checked`);
    await c.snap(host, 'host-save-on', HOST);
    await d.click(host, button('All items'));
    const page = await over('/app', { email: 'novo@example.com', pass: typed });
    await d.click(page, button('Sign in'));
    await waitFor(d, page, text('Welcome'));
    await pause(1500);
    const popup = await popupOver(page);
    await waitFor(d, popup, button('Do not offer on this site'));
    await c.snap(popup, 'popup-save-offer', POPUP);
    await d.click(popup, button('Do not offer on this site'));
    await waitGone(d, popup, tid('popup-save'));
    await settings();
    await waitFor(d, host, tid('save-refused'));
    await c.snap(host, 'host-save-refused', HOST);
    await d.click(host, button('All items'));
    await d.close(popup);
    await d.close(page);
  });
}

async function capture(c: Capture, site: Site): Promise<void> {
  const { d } = c;
  const popupUrl = d.page('popup.html');

  if (process.env.AUDIT_ONLY === 'fill') {
    const host = c.track(await d.open(d.page('index.html')));
    await createVault(d, host);
    await newLogin(d, host, 'Harbor Credit Union', `${site.origin}/login`);
    await filling(c, site, host);
    return;
  }
  if (process.env.AUDIT_ONLY === 'save') {
    const host = c.track(await d.open(d.page('index.html')));
    await createVault(d, host);
    await newLogin(d, host, 'Harbor Credit Union', `${site.origin}/login`);
    await d.click(host, button('All items'));
    await saving(c, site, host);
    return;
  }
  const login = `${site.origin}/login`;

  await c.part(['popup-locked'], async () => {
    const popup = c.track(await d.open(popupUrl));
    await waitFor(d, popup, tid('popup'));
    await c.snap(popup, 'popup-locked', POPUP, 'Popup-bloqueado');
    await d.close(popup);
  });

  const host = c.track(await d.open(d.page('index.html')));
  await c.part(['host-welcome', 'host-pair'], async () => {
    await waitFor(d, host, tid('no-server'));
    await c.snap(host, 'host-welcome', HOST, 'Ext-boas-vindas');
    await d.click(host, button('Use the vault of another device'));
    await waitGone(d, host, tid('no-server'));
    await pause(500);
    await c.snap(host, 'host-pair', HOST, 'Ext-parear');
    await d.click(host, button('Cancel'));
    await waitFor(d, host, tid('no-server'));
  });

  await c.part(['host-version'], async () => {
    await d.run(
      host,
      (key: string) => {
        localStorage.setItem(key, JSON.stringify({ version: '0.9.0', hash: 'a'.repeat(64) }));
      },
      STORAGE_KEY,
    );
    await d.reload(host);
    await waitFor(d, host, tid('version-lock'));
    await c.snap(host, 'host-version', HOST, 'Ext-versao');
    await d.click(host, button('Confirm this version'));
    await waitFor(d, host, tid('no-server'));
  });

  const ready = await c.part(['host-passkeys', 'host-about'], async () => {
    await createVault(d, host);
    await newLogin(d, host, 'Harbor Credit Union', login);
    await newLogin(d, host, 'Corner Forum', 'https://forum.example/');
    await newLogin(d, host, 'Elsewhere', 'https://other.example/');
    await d.click(host, button('Favorite'));
    await waitFor(d, host, tid('toast'));
    await d.click(host, button('Settings'));
    await d.click(host, tid('settings-sitePasskeys'));
    await waitFor(d, host, tid('site-passkeys-switch'));
    await c.snap(host, 'host-passkeys', HOST, 'Ext-passkeys');
    await d.click(host, back());
    await d.click(host, tid('settings-about'));
    await pause(300);
    await c.snap(host, 'host-about', HOST, 'Sobre');
    await d.click(host, button('All items'));
  });
  if (!ready) return;

  // The strength worker runs under the extension's own policy (D362).
  await c.part(['host-health', 'host-recovery'], async () => {
    await d.click(host, button('Settings'));
    await d.click(host, tid('settings-health'));
    await waitFor(d, host, `${tid('health')}[data-running="false"]`, 60_000);
    await c.snap(host, 'host-health', HOST, 'Saude');
    await d.click(host, back());
    await d.click(host, tid('settings-copies'));
    await waitFor(d, host, tid('copies'));
    await c.snap(host, 'host-recovery', HOST, 'Main');
    await d.click(host, button('All items'));
  });

  const page = c.track(await d.open(login));

  await c.part(['popup-match', 'popup-search', 'popup-empty'], async () => {
    const popup = c.track(await d.openBehind(popupUrl, page));
    await waitFor(d, popup, tid('popup-matches'));
    await c.snap(popup, 'popup-match', POPUP, 'Popup');
    await d.fill(popup, 'input[type="search"]', 'bank ana');
    await d.fill(popup, 'input[type="search"]', 'harbor');
    await pause(300);
    await c.snap(popup, 'popup-search', POPUP);
    await d.fill(popup, 'input[type="search"]', 'nothing here');
    await waitFor(d, popup, text('Nothing found.'));
    await c.snap(popup, 'popup-empty', POPUP, 'Busca-vazia');
    await d.close(popup);
  });

  await c.part(['popup-nofill', 'popup-copied'], async () => {
    // Opened as a tab of its own, the popup's active tab is its own page, which cannot be filled.
    const popup = c.track(await d.open(popupUrl));
    await waitFor(d, popup, tid('popup-items'));
    await c.snap(popup, 'popup-nofill', POPUP);
    await d.click(popup, button('Copy password', 'popup-items'));
    await waitFor(d, popup, tid('toast'));
    await c.snap(popup, 'popup-copied', POPUP, 'Popup-sem-login');
    await d.close(popup);
  });

  await filling(c, site, host);

  const passkeys = await c.part(['confirm-none', 'confirm-create', 'confirm-get'], async () => {
    // The session host registers the passkey scripts once unlocked: a new load of the page runs them.
    await until(
      async () => {
        await d.reload(page);
        return (await d.run(page, () => document.documentElement.dataset.patched)) === 'true';
      },
      'the passkey scripts in the page',
      30_000,
    );

    let opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'get');
    let confirm = c.track(await opened());
    await waitFor(d, confirm, button('Cancel'));
    await c.snap(confirm, 'confirm-none', CONFIRM, 'Passkey-sem');
    await d.click(confirm, button('Cancel'));
    await until(async () => (await d.run(page, result)) !== 'waiting', 'the get to end');

    opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'create');
    confirm = c.track(await opened());
    await waitFor(d, confirm, armed('confirm-save'));
    await c.snap(confirm, 'confirm-create', CONFIRM);
    // Saved into the site's login, which then holds it: the replace shows that item first (D314).
    await d.click(confirm, `xpath=//label[.//*[normalize-space(text())='Harbor Credit Union']]`);
    await d.click(confirm, tid('confirm-save'));
    await until(async () => (await d.run(page, result)) === 'ok', 'the create to end');

    opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'get');
    confirm = c.track(await opened());
    await waitFor(d, confirm, armed('confirm-use'));
    await c.snap(confirm, 'confirm-get', CONFIRM, 'Passkey-entrar');
    await d.click(confirm, tid('confirm-use'));
    await until(async () => (await d.run(page, result)) === 'ok', 'the get to end');
  });
  if (!passkeys) return;

  await c.part(['confirm-replace'], async () => {
    const opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'create');
    const confirm = c.track(await opened());
    await waitFor(d, confirm, armed('confirm-save'));
    await c.snap(confirm, 'confirm-replace', CONFIRM, 'Passkey-salvar');
    await d.click(confirm, button('Cancel'));
    await until(async () => (await d.run(page, result)) !== 'waiting', 'the create to end');
  });

  // Firefox has no `featurePolicy`, so a frame of another origin is refused there (extension.md §7).
  if (c.run.browser === 'chrome') {
    await c.part(['confirm-frame'], async () => {
      const opened = d.nextWindow('confirm.html');
      await d.run(page, ask, 'frame-create');
      const confirm = c.track(await opened());
      await waitFor(d, confirm, armed('confirm-save'));
      await c.snap(confirm, 'confirm-frame', CONFIRM, 'Passkey-frame');
      await d.click(confirm, button('Cancel'));
    });
  }

  await c.part(['confirm-ended'], async () => {
    const opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'get');
    const confirm = c.track(await opened());
    await waitFor(d, confirm, armed('confirm-use'));
    const url = await d.run(confirm, () => location.href);
    await d.click(confirm, button('Cancel'));
    await until(async () => (await d.run(page, result)) !== 'waiting', 'the get to end');
    // The window again, once its request ended: what a window left behind shows.
    const again = c.track(await d.open(url));
    await waitFor(d, again, text('This request has ended.'));
    await c.snap(again, 'confirm-ended', CONFIRM, 'Passkey-encerrado');
    await d.close(again);
  });

  await saving(c, site, host);

  await c.part(['confirm-locked'], async () => {
    // The popup's Lock locks the session host and closes the popup.
    const popup = c.track(await d.open(popupUrl));
    await waitFor(d, popup, button('Lock'));
    await d.click(popup, button('Lock'));
    await waitFor(d, host, tid('unlock-password'));
    await d.close(popup);
    const opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'get');
    const confirm = c.track(await opened());
    await waitFor(d, confirm, text('BlindVault is locked'));
    await c.snap(confirm, 'confirm-locked', CONFIRM, 'Passkey-bloqueado');
    await d.close(confirm);
  });
}

for (const run of RUNS) {
  test(`captures the extension's screens, ${run.name}`, async () => {
    test.skip(test.info().project.name !== run.name, 'each project captures its own run');
    setLanguage(run.language);
    const site = await serveSite();
    const d =
      run.browser === 'chrome'
        ? await chrome(run.language)
        : await firefox(run.language, mkdtempSync(join(tmpdir(), 'blindvault-audit-firefox-')));
    try {
      await capture(new Capture(d, run), site);
    } finally {
      await d.quit();
      await site.close();
    }
  });
}
