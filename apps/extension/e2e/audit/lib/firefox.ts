// The audit's Firefox, through Marionette: Playwright cannot open a `moz-extension:` page
// (extension.md §12), Marionette can once the page is opened from the browser's chrome, which takes
// MOZ_REMOTE_ALLOW_SYSTEM_ACCESS. Installed Firefox, headless, in a profile made for the run: the
// test copy of the package as a temporary add-on, its UUID fixed by preference so its pages have a
// known address, the test site's names mapped here and its certificate taken. Nothing is added to
// the project: the protocol is length-prefixed JSON over a socket.

import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';

import { domChecks } from '../../../../web/e2e/audit/lib/audit';
import { TAGS } from '../../../../web/e2e/axe';
import { withHosts } from '../../fixtures';
import { type Checks, type Violation } from '../../../../web/e2e/audit/lib/audit';
import { type Driver, type Shot, type Tab, pause, until } from './driver';
import { FRAME_HOST, type Language, PACKAGES, SITE_HOST, type Theme } from './env';

const FIREFOX = process.env.AUDIT_FIREFOX ?? '/Applications/Firefox.app/Contents/MacOS/firefox';
const ADDON = 'blindvault@allisson.github.io';
const UUID = '6f1c3a2e-0b7d-4e59-9a1f-3c2b8d4e5f60';
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

/** axe-core's source, from the package the web's audit already uses. */
function axeSource(): string {
  const web = createRequire(new URL('../../../../web/e2e/axe.ts', import.meta.url));
  const axe = createRequire(web.resolve('@axe-core/playwright')).resolve('axe-core/axe.min.js');
  return readFileSync(axe, 'utf8');
}

class Marionette {
  private buffer = Buffer.alloc(0);
  private waiting: ((message: unknown) => void)[] = [];
  private next = 0;

  private constructor(private readonly socket: Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        const colon = this.buffer.indexOf(':');
        if (colon < 0) return;
        const length = Number(this.buffer.subarray(0, colon).toString());
        if (this.buffer.length < colon + 1 + length) return;
        const body = this.buffer.subarray(colon + 1, colon + 1 + length).toString();
        this.buffer = this.buffer.subarray(colon + 1 + length);
        this.waiting.shift()?.(JSON.parse(body));
      }
    });
  }

  static async connect(port: number): Promise<Marionette> {
    for (let attempt = 0; ; attempt++) {
      try {
        const socket = await new Promise<Socket>((resolve, reject) => {
          const s = connect(port, '127.0.0.1', () => {
            resolve(s);
          });
          s.once('error', reject);
        });
        const m = new Marionette(socket);
        await new Promise((resolve) => m.waiting.push(resolve));
        return m;
      } catch (error) {
        if (attempt > 150) throw error;
        await pause(200);
      }
    }
  }

  async cmd<T = unknown>(name: string, params: object = {}): Promise<T> {
    const body = Buffer.from(JSON.stringify([0, ++this.next, name, params]));
    const answer = new Promise<unknown>((resolve) => this.waiting.push(resolve));
    this.socket.write(Buffer.concat([Buffer.from(`${String(body.length)}:`), body]));
    const [, , error, result] = (await answer) as [number, number, unknown, T];
    if (error) {
      const message = (error as { message?: string }).message ?? JSON.stringify(error);
      throw new Error(`${name}: ${message}`);
    }
    return result;
  }

  close(): void {
    this.socket.destroy();
  }
}

/** Runs in the browser's chrome: the main window's gBrowser opens `url`, selected or not. */
function addTab(url: string, select: boolean): void {
  interface Browser {
    gBrowser: { addTab(url: string, options: object): unknown; selectedTab: unknown };
  }
  interface Services {
    wm: { getEnumerator(type: string): Iterable<Browser> };
    scriptSecurityManager: { getSystemPrincipal(): unknown };
  }
  const services = (globalThis as unknown as { Services: Services }).Services;
  const [main] = services.wm.getEnumerator('navigator:browser');
  if (!main) throw new Error('no browser window');
  const tab = main.gBrowser.addTab(url, {
    triggeringPrincipal: services.scriptSecurityManager.getSystemPrincipal(),
  });
  if (select) main.gBrowser.selectedTab = tab;
  // Kept on the window: each script runs in a sandbox of its own.
  (main as Browser & { auditTab?: unknown }).auditTab = tab;
}

/** Runs in the browser's chrome: whether the tab `addTab` opened last is done loading. */
function tabLoaded(): boolean {
  interface Tab {
    linkedBrowser: { webProgress: { isLoadingDocument: boolean } };
  }
  const services = (
    globalThis as unknown as {
      Services: { wm: { getEnumerator(type: string): Iterable<{ auditTab?: Tab }> } };
    }
  ).Services;
  const [main] = services.wm.getEnumerator('navigator:browser');
  const tab = main?.auditTab;
  return tab !== undefined && !tab.linkedBrowser.webProgress.isLoadingDocument;
}

/** Runs in the browser's chrome: the content's `prefers-color-scheme`, 0 dark and 1 light. */
function setScheme(dark: boolean): void {
  const services = (
    globalThis as unknown as {
      Services: { prefs: { setIntPref(name: string, value: number): void } };
    }
  ).Services;
  services.prefs.setIntPref('layout.css.prefers-color-scheme.content-override', dark ? 0 : 1);
}

let ports = 2900;

export async function firefox(language: Language, profile: string): Promise<Driver> {
  const port = ports++ + (language === 'en' ? 0 : 50);
  const extension = withHosts(['<all_urls>'], PACKAGES.firefox);
  const prefs: Record<string, string | number | boolean> = {
    'marionette.port': port,
    'browser.shell.checkDefaultBrowser': false,
    'datareporting.policy.dataSubmissionEnabled': false,
    'browser.aboutwelcome.enabled': false,
    'extensions.webextensions.uuids': JSON.stringify({ [ADDON]: UUID }),
    'intl.accept_languages': language === 'en' ? 'en-US, en' : 'pt-BR, pt',
    'intl.locale.requested': language === 'en' ? 'en-US' : 'pt-BR',
    'ui.prefersReducedMotion': 1,
    'network.dns.localDomains': `${SITE_HOST},${FRAME_HOST}`,
    'layout.css.prefers-color-scheme.content-override': 1,
  };
  writeFileSync(
    join(profile, 'user.js'),
    Object.entries(prefs)
      .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`)
      .join(''),
  );
  const child: ChildProcess = spawn(
    FIREFOX,
    ['-marionette', '-headless', '-no-remote', '-profile', profile],
    {
      stdio: 'ignore',
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    },
  );
  const m = await Marionette.connect(port);
  await m.cmd('WebDriver:NewSession', {
    capabilities: { alwaysMatch: { acceptInsecureCerts: true } },
  });
  await m.cmd('Addon:Install', { path: extension, temporary: true });
  const axe = axeSource();

  let current = (await m.cmd<{ value: string }>('WebDriver:GetWindowHandle')).value;
  const handles = async () => m.cmd<string[]>('WebDriver:GetWindowHandles');
  const focus = async (tab: Tab, front = false) => {
    if (tab.id === current && !front) return;
    await m.cmd('WebDriver:SwitchToWindow', { handle: tab.id, focus: front });
    current = tab.id;
  };
  const inChrome = async <T = unknown>(script: string, args: unknown[]): Promise<T> => {
    await m.cmd('Marionette:SetContext', { value: 'chrome' });
    try {
      return (await m.cmd<{ value: T }>('WebDriver:ExecuteScript', { script, args })).value;
    } finally {
      await m.cmd('Marionette:SetContext', { value: 'content' });
    }
  };
  // The test site's certificate, made for the run: acceptInsecureCerts leaves the tabs the chrome
  // opens to the error page.
  await inChrome(
    `Cc['@mozilla.org/security/certoverride;1'].getService(Ci.nsICertOverrideService)
       .setDisableAllSecurityChecksAndLetAttackersInterceptMyData(true);`,
    [],
  );
  const script = async <T>(tab: Tab, body: string, args: unknown[] = []): Promise<T> => {
    await focus(tab);
    return (await m.cmd<{ value: T }>('WebDriver:ExecuteScript', { script: body, args })).value;
  };
  const loaded = async (tab: Tab) => {
    await until(
      async () =>
        (await script<string>(tab, 'return document.readyState;').catch(() => '')) === 'complete',
      'page load',
    );
  };
  /** Opens `url` from the chrome, and answers the new handle once its page loaded. */
  const opened = async (url: string, select: boolean): Promise<Tab> => {
    const before = new Set(await handles());
    await inChrome(`(${addTab.toString()})(...arguments)`, [url, select]);
    if (!select) {
      // A background tab is read without selecting it: switching to it would make it the active
      // tab before its page asked which one is.
      await pause(500);
      await until(
        () => inChrome<boolean>(`return (${tabLoaded.toString()})();`, []),
        'the background tab',
      );
    }
    let handle: string | undefined;
    await until(async () => {
      handle = (await handles()).find((h) => !before.has(h));
      return handle !== undefined;
    }, 'a new tab');
    const tab = { id: handle ?? '' };
    await loaded(tab);
    return tab;
  };
  const elements = async (tab: Tab, selector: string): Promise<string[]> => {
    await focus(tab);
    const xpath = selector.startsWith('xpath=');
    const found = await m
      .cmd<Record<string, string>[]>('WebDriver:FindElements', {
        using: xpath ? 'xpath' : 'css selector',
        value: xpath ? selector.slice('xpath='.length) : selector,
      })
      .catch(() => []);
    const shown: string[] = [];
    for (const element of found) {
      const id = element[ELEMENT];
      if (id === undefined) continue;
      const displayed = await m
        .cmd<{ value: boolean }>('WebDriver:IsElementDisplayed', { id })
        .catch(() => ({ value: false }));
      if (displayed.value) shown.push(id);
    }
    return shown;
  };
  const first = async (tab: Tab, selector: string): Promise<string> => {
    const [id] = await elements(tab, selector);
    if (id === undefined) throw new Error(`not shown: ${selector}`);
    return id;
  };
  /** Sizes the tab's window so its view is `size`: the window's frame is measured first. */
  const resize = async (tab: Tab, width: number, height: number) => {
    await focus(tab);
    const [dx, dy] = await script<[number, number]>(
      tab,
      'return [window.outerWidth - window.innerWidth, window.outerHeight - window.innerHeight];',
    );
    await m.cmd('WebDriver:SetWindowRect', { width: width + dx, height: height + dy });
  };

  return {
    page: (path) => `moz-extension://${UUID}/${path}`,
    open: async (url) => {
      const tab = await opened(url, true);
      await focus(tab, true);
      return tab;
    },
    openBehind: async (url, active) => {
      await focus(active, true);
      const tab = await opened(url, false);
      await focus(tab, true);
      return tab;
    },
    nextWindow: (path) => {
      const before = handles();
      return async () => {
        const known = new Set(await before);
        let found: Tab | undefined;
        await until(async () => {
          for (const handle of await handles()) {
            if (known.has(handle)) continue;
            await focus({ id: handle });
            const url = (await m.cmd<{ value: string }>('WebDriver:GetCurrentURL')).value;
            if (url.includes(path)) found = { id: handle };
            else known.add(handle);
          }
          return found !== undefined;
        }, `a window at ${path}`);
        if (!found) throw new Error(`no window at ${path}`);
        await loaded(found);
        return found;
      };
    },
    reload: async (tab) => {
      // Refresh waits on the page's load and fails on the test site: the page reloads itself.
      await script(tab, 'setTimeout(() => location.reload(), 0); return true;');
      await pause(500);
      await loaded(tab);
    },
    close: async (tab) => {
      if (!(await handles()).includes(tab.id)) return;
      await focus(tab);
      await m.cmd('WebDriver:CloseWindow');
      const [rest] = await handles();
      if (rest !== undefined) await focus({ id: rest });
    },
    count: async (tab, selector) => {
      if (!(await handles()).includes(tab.id)) return 0;
      return (await elements(tab, selector)).length;
    },
    click: async (tab, selector) => {
      await m.cmd('WebDriver:ElementClick', { id: await first(tab, selector) });
    },
    fill: async (tab, selector, text) => {
      const id = await first(tab, selector);
      await m.cmd('WebDriver:ElementClear', { id });
      if (text !== '') await m.cmd('WebDriver:ElementSendKeys', { id, text });
    },
    run: async <T>(tab: Tab, fn: (...args: never[]) => T | Promise<T>, ...args: unknown[]) =>
      script<T>(tab, `return (${fn.toString()}).apply(null, arguments);`, args),
    shoot: async (tab, size, theme: Theme, file, checks) => {
      await inChrome(`(${setScheme.toString()})(...arguments)`, [theme === 'dark']);
      await resize(tab, size.width, size.height);
      await until(
        async () =>
          (await script<string | null>(
            tab,
            'return document.documentElement.getAttribute("data-theme");',
          )) === theme,
        `the ${theme} theme`,
      );
      // A browser window is no narrower than about 500 px: under it, the root takes the view's size
      // and, transformed, holds what is fixed, as the popup's own view would; it alone is taken.
      const narrow = await script<boolean>(
        tab,
        `const [w, h] = arguments;
         if (window.innerWidth <= w) return false;
         document.documentElement.style.cssText +=
           ';width:' + w + 'px;height:' + h + 'px;overflow:auto;transform:translateZ(0)';
         return true;`,
        [size.width, size.height],
      );
      await script(tab, 'return document.fonts.ready.then(() => true);');
      await pause(300);
      const png = await m.cmd<{ value: string }>(
        'WebDriver:TakeScreenshot',
        narrow ? { id: await first(tab, 'html'), full: false } : { full: false },
      );
      writeFileSync(file, Buffer.from(png.value, 'base64'));
      const violations = await script<Violation[]>(
        tab,
        `${axe}
         return axe.run(document, { runOnly: { type: 'tag', values: arguments[0] } }).then(
           (r) => r.violations.map((v) => ({
             id: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(' ')) })),
           (e) => [{ id: 'axe-failed', impact: null, targets: [String(e)] }]);`,
        [TAGS],
      ).catch((error: unknown) => [
        { id: 'axe-failed', impact: null, targets: [String(error).split('\n')[0] ?? ''] },
      ]);
      const shot: Shot = checks
        ? {
            violations,
            checks: await script<Checks>(tab, `return (${domChecks.toString()})();`),
          }
        : { violations };
      if (narrow) {
        await script(
          tab,
          `const s = document.documentElement.style;
           for (const p of ['width', 'height', 'overflow', 'transform']) s.removeProperty(p);`,
        );
      }
      return shot;
    },
    debug: async (tab, file) => {
      try {
        await focus(tab);
        const png = await m.cmd<{ value: string }>('WebDriver:TakeScreenshot', { full: false });
        writeFileSync(file, Buffer.from(png.value, 'base64'));
      } catch {
        // the tab is gone
      }
    },
    quit: async () => {
      await m.cmd('WebDriver:DeleteSession').catch(() => undefined);
      m.close();
      child.kill();
      await pause(500);
    },
  };
}
