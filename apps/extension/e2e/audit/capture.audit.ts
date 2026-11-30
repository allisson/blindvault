// The extension's screen audit (D319), as the web's (D318): every screen of the extension's own,
// the popup at its 320 px, the passkey window at its 420 × 640 and the session host's screens that
// only the extension has, in English and Portuguese, in the light and dark themes, in Chrome
// (Playwright) and in Firefox (Marionette, see firefox.ts). The web's screens the session host also
// shows are D318's. Each state is captured with axe and the DOM checks of the web's audit into
// apps/extension/audit-results/, beside the prototype's artboard by sheets.audit.ts. A state a run
// cannot reach is a line of skips.jsonl, with why; nothing here asserts what a screen looks like.
// `pnpm --filter @blindvault/extension audit:capture`, outside the test run.

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { test } from '@playwright/test';

import { setLanguage, variants } from '../../../web/e2e/audit/lib/i18n';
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
  PASSWORD,
  POPUP,
  RUNS,
  type Run,
  SECRET,
  type Size,
  THEMES,
} from './lib/env';
import { type Site, serveSite } from './lib/site';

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

/** A field of the item editor, by its label in the run's language. */
const field = (en: string): string =>
  variants(en)
    .map((label) => tid(`input-${label}`))
    .join(', ');

async function createVault(d: Driver, host: Tab): Promise<void> {
  await d.click(host, button('Create a new vault'));
  await waitFor(d, host, tid('recovery-phrase'));
  const words = await d.run(host, () =>
    Array.from(
      { length: 24 },
      (_, i) =>
        document.querySelector(`[data-testid="phrase-word-${String(i + 1)}"]`)?.textContent ?? '',
    ),
  );
  await d.click(host, button('I wrote them down'));
  await waitFor(d, host, '[data-testid^="confirm-word-"]');
  const positions = await d.run(host, () =>
    Array.from(document.querySelectorAll('[data-testid^="confirm-word-"]'), (el) =>
      Number((el.getAttribute('data-testid') ?? '').replace('confirm-word-', '')),
    ),
  );
  for (const n of positions)
    await d.fill(host, tid(`confirm-word-${String(n)}`), words[n - 1] ?? '');
  await d.click(host, button('Confirm'));
  await waitFor(d, host, tid('new-password'));
  await d.fill(host, tid('new-password'), PASSWORD);
  await d.fill(host, tid('confirm-password'), PASSWORD);
  await d.click(host, button('Create vault'));
  await waitFor(d, host, button('Open the vault'), 90_000);
  await d.click(host, button('Open the vault'));
  await waitGone(d, host, tid('ready'));
}

async function newLogin(d: Driver, host: Tab, title: string, website: string): Promise<void> {
  await d.click(host, button('New item'));
  await d.click(host, button('Login'));
  await waitFor(d, host, tid('item-title'));
  await d.fill(host, tid('item-title'), title);
  await d.fill(host, field('Username'), 'ana.lima');
  await d.fill(host, field('Password'), SECRET);
  await d.fill(host, field('Website'), website);
  await d.click(host, button('Save'));
  await waitFor(d, host, `xpath=//h1[normalize-space(.)='${title}']`);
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

async function capture(c: Capture, site: Site): Promise<void> {
  const { d } = c;
  const popupUrl = d.page('popup.html');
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
    await newLogin(d, host, 'Elsewhere', 'https://other.example/');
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

  const page = c.track(await d.open(login));

  await c.part(['popup-match', 'popup-search', 'popup-empty'], async () => {
    const popup = c.track(await d.openBehind(popupUrl, page));
    await waitFor(d, popup, tid('popup-matches'));
    await c.snap(popup, 'popup-match', POPUP, 'Ext-popup');
    await d.fill(popup, 'input[type="search"]', 'bank ana');
    await d.fill(popup, 'input[type="search"]', 'harbor');
    await pause(300);
    await c.snap(popup, 'popup-search', POPUP);
    await d.fill(popup, 'input[type="search"]', 'nothing here');
    await waitFor(d, popup, text('No login found.'));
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

  await c.part(['confirm-frame'], async () => {
    const opened = d.nextWindow('confirm.html');
    await d.run(page, ask, 'frame-create');
    const confirm = c.track(await opened());
    await waitFor(d, confirm, armed('confirm-save'));
    await c.snap(confirm, 'confirm-frame', CONFIRM, 'Passkey-frame');
    await d.click(confirm, button('Cancel'));
  });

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

  await c.part(['confirm-locked'], async () => {
    // The popup's Lock locks the session host and closes the popup.
    const popup = c.track(await d.open(popupUrl));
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
