// The audit's A54: the debug build over ADB, its WebViews driven through their DevTools socket
// (`FLAG_SECURE` blanks `screencap`, D314), the theme the system's (`cmd uimode night`, which the
// shell's windows pass on as `prefers-color-scheme`), and a notification that tells the owner the
// step only a finger can take. The system settings it changes are read first and set back by
// `restore`.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { type Browser, type Page, chromium } from '@playwright/test';

import { OUT, type Theme } from './env';

export const PACKAGE = 'io.github.allisson.blindvault.debug';
const CLASSES = 'io.github.allisson.blindvault';
const PORT = 9333;

export function adb(...args: string[]): string {
  return execFileSync('adb', args, { encoding: 'utf8' }).trim();
}

/** A command in the device's shell, `args` quoted for it. */
export function shell(...args: string[]): string {
  const quoted = args.map((a) => (/^[\w./:@=-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`));
  return adb('shell', quoted.join(' '));
}

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Shows `text` on the device, for the step the owner takes there. */
export function notify(text: string): void {
  shell(
    'cmd',
    'notification',
    'post',
    '-S',
    'bigtext',
    '-t',
    'Auditoria BlindVault',
    'audit',
    text,
  );
}

const SETTINGS = [
  ['secure', 'autofill_service', `${PACKAGE}/${CLASSES}.FillService`],
  ['secure', 'credential_service', `${PACKAGE}/${CLASSES}.ProviderService`],
  ['secure', 'credential_service_primary', `${PACKAGE}/${CLASSES}.ProviderService`],
  ['global', 'stay_on_while_plugged_in', '7'],
] as const;

export interface Saved {
  readonly settings: readonly (readonly [string, string, string])[];
  readonly night: boolean;
}

/**
 * What `prepare` read, until `restore` sets it back: a run stopped midway leaves it behind. The path
 * holds no `..`, or it would not be found once the capture's directory is deleted.
 */
const SAVED = join(OUT, '../device-settings.json');

/**
 * Points autofill and Credential Manager at the debug build and keeps the screen on, after setting
 * back what a run stopped midway left changed.
 */
export function prepare(): Saved {
  if (existsSync(SAVED)) restore(JSON.parse(readFileSync(SAVED, 'utf8')) as Saved);
  const saved: Saved = {
    settings: SETTINGS.map(([ns, key]) => [ns, key, shell('settings', 'get', ns, key)] as const),
    night: shell('cmd', 'uimode', 'night').endsWith('yes'),
  };
  mkdirSync(dirname(SAVED), { recursive: true });
  writeFileSync(SAVED, JSON.stringify(saved));
  for (const [ns, key, value] of SETTINGS) shell('settings', 'put', ns, key, value);
  return saved;
}

export function restore(saved: Saved): void {
  for (const [ns, key, value] of saved.settings) {
    if (value === 'null') shell('settings', 'delete', ns, key);
    else shell('settings', 'put', ns, key, value);
  }
  shell('cmd', 'uimode', 'night', saved.night ? 'yes' : 'no');
  rmSync(SAVED, { force: true });
}

/** Erases the debug build's data and opens its main window. */
export function freshStart(): void {
  shell('pm', 'clear', PACKAGE);
  launch();
}

export function launch(): void {
  shell('am', 'start', '-W', '-n', `${PACKAGE}/${CLASSES}.MainActivity`);
}

/** The app's windows: one page per WebView, all behind the process's one DevTools socket. */
export class Device {
  private browser: Browser | undefined;
  private pid = '';

  private async connect(): Promise<Browser | undefined> {
    const pid = shell('pidof', PACKAGE).split(/\s+/)[0] ?? '';
    if (pid === '') return undefined;
    if (pid !== this.pid || !this.browser?.isConnected()) {
      await this.browser?.close().catch(() => undefined);
      adb('forward', `tcp:${String(PORT)}`, `localabstract:webview_devtools_remote_${pid}`);
      this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(PORT)}`);
      this.pid = pid;
    }
    return this.browser;
  }

  /** The window that shows `file`, once it does, with the system's theme and no motion. */
  async page(file: 'index.html' | 'provider.html', timeout = 60_000): Promise<Page> {
    const end = Date.now() + timeout;
    for (;;) {
      const browser = await this.connect().catch(() => undefined);
      const page = browser
        ?.contexts()
        .flatMap((c) => c.pages())
        .find((p) => !p.isClosed() && new URL(p.url()).pathname === `/${file}`);
      if (page) {
        await page.emulateMedia({ colorScheme: null, reducedMotion: 'reduce' });
        // A page from connectOverCDP has no timeout of its own: a wait that cannot end would hang.
        page.setDefaultTimeout(60_000);
        return page;
      }
      if (Date.now() > end) throw new Error(`no window shows ${file}`);
      await pause(1000);
    }
  }

  /** Every open window, for the debug screenshots. */
  pages(): Page[] {
    return this.browser?.contexts().flatMap((c) => c.pages()) ?? [];
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
    adb('forward', '--remove', `tcp:${String(PORT)}`);
  }
}

/** The system's theme, and `page` once it shows it. */
export async function setTheme(page: Page, theme: Theme): Promise<void> {
  shell('cmd', 'uimode', 'night', theme === 'dark' ? 'yes' : 'no');
  await page.locator(`html[data-theme="${theme}"]`).waitFor({ state: 'attached' });
}
