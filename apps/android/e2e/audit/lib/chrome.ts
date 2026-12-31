// The A54's Chrome, which starts each provider request (see capture.audit.ts): a tab the audit opens
// itself, clicked through Chrome's DevTools socket (only that tab), then the system's Credential
// Manager sheet or autofill list tapped over ADB. The owner's other tabs are never touched.

import { adb, shell } from './device';

const PORT = 9444;

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

interface Target {
  readonly id: string;
  readonly type: string;
  readonly url: string;
}

/** Chrome's tabs; none while Chrome is not running, whose socket then takes no answer. */
async function targets(): Promise<Target[]> {
  adb('forward', `tcp:${String(PORT)}`, 'localabstract:chrome_devtools_remote');
  try {
    const response = await fetch(`http://127.0.0.1:${String(PORT)}/json`, {
      signal: AbortSignal.timeout(5000),
    });
    return ((await response.json()) as Target[]).filter((t) => t.type === 'page');
  } catch {
    return [];
  }
}

/** One DevTools call on the tab `id`. */
async function call(id: string, method: string, params: object = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${String(PORT)}/devtools/page/${id}`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  try {
    return await new Promise((resolve) => {
      ws.onmessage = (event) => {
        resolve((JSON.parse(String(event.data)) as { result?: unknown }).result);
      };
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally {
    ws.close();
  }
}

async function evaluate<T>(id: string, expression: string): Promise<T> {
  const result = (await call(id, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })) as { result: { value: T } };
  return result.result.value;
}

/** Chrome in front. */
function front(): void {
  shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  shell('am', 'start', '-n', 'com.android.chrome/com.google.android.apps.chrome.Main');
}

/** A new tab at `url`, opened by the audit: its DevTools id. */
export async function openTab(url: string): Promise<string> {
  const before = new Set((await targets()).map((t) => t.id));
  shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  shell('am', 'start', '-a', 'android.intent.action.VIEW', '-d', url, 'com.android.chrome');
  for (let i = 0; i < 30; i++) {
    await pause(1000);
    const tab = (await targets()).find((t) => !before.has(t.id) && t.url.startsWith(url));
    if (tab) {
      await pause(3000);
      return tab.id;
    }
  }
  throw new Error(`Chrome opened no tab at ${url}`);
}

/** Reloads the tab, which drops a request left pending. */
export async function reload(id: string): Promise<void> {
  front();
  await call(id, 'Page.reload');
  await pause(4000);
}

/** Types `user` into the page's first text field, if given, and clicks the button `label`. */
export async function click(id: string, label: string, user?: string): Promise<void> {
  front();
  await pause(1500);
  if (user !== undefined) {
    await evaluate(
      id,
      `(() => { const i = document.querySelector('input[type=text], input:not([type])'); i.focus(); i.value = ${JSON.stringify(user)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
  }
  const at = await evaluate<[number, number] | null>(
    id,
    `(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
  );
  if (!at) throw new Error(`no button ${label}`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await call(id, 'Input.dispatchMouseEvent', {
      type,
      x: at[0],
      y: at[1],
      button: 'left',
      clickCount: 1,
    });
  }
}

/** Puts `html` in place of the tab's body: a form of the audit's on a site served over `https:`. */
export async function setBody(id: string, html: string): Promise<void> {
  await evaluate(id, `void (document.body.innerHTML = ${JSON.stringify(html)})`);
}

/** The texts on screen with their centre, from the accessibility tree. */
function screen(): { text: string; x: number; y: number }[] {
  shell('uiautomator', 'dump', '/sdcard/audit-ui.xml');
  const xml = shell('cat', '/sdcard/audit-ui.xml');
  shell('rm', '-f', '/sdcard/audit-ui.xml');
  const nodes: { text: string; x: number; y: number }[] = [];
  for (const m of xml.matchAll(
    /<node [^>]*?text="([^"]+)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,
  )) {
    const [, text = '', x1 = '0', y1 = '0', x2 = '0', y2 = '0'] = m;
    nodes.push({ text, x: (Number(x1) + Number(x2)) / 2, y: (Number(y1) + Number(y2)) / 2 });
  }
  return nodes;
}

/** Taps the system sheet's button whose text is one of `labels`, once it shows. */
export async function tapSheet(labels: readonly string[]): Promise<void> {
  for (let i = 0; i < 15; i++) {
    await pause(1000);
    const node = screen().find((n) => labels.includes(n.text));
    if (node) {
      shell('input', 'tap', String(Math.round(node.x)), String(Math.round(node.y)));
      return;
    }
  }
  throw new Error(`no sheet with ${labels.join(' / ')}`);
}

/** Taps the field `selector` as a finger would: autofill sees no focus set by a script. */
async function tapField(id: string, selector: string): Promise<void> {
  front();
  await pause(1500);
  const at = await evaluate<[number, number, number]>(
    id,
    `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio]; })()`,
  );
  // The page starts under the address bar: its node holds the page's host.
  const host = new URL((await targets()).find((t) => t.id === id)?.url ?? 'about:blank').host;
  shell('uiautomator', 'dump', '/sdcard/audit-ui.xml');
  const xml = shell('cat', '/sdcard/audit-ui.xml');
  const bar = new RegExp(`text="${host}[^"]*"[^>]*?bounds="\\[\\d+,\\d+\\]\\[\\d+,(\\d+)\\]"`).exec(
    xml,
  );
  const top = Number(bar?.[1] ?? '0');
  shell('input', 'tap', String(Math.round(at[0] * at[2])), String(Math.round(top + at[1] * at[2])));
}

/** Types each value into its field, by selector, over ADB, which can lose keys: checked, and again. */
export async function type(id: string, values: Readonly<Record<string, string>>): Promise<void> {
  for (const [selector, value] of Object.entries(values)) {
    const field = `document.querySelector(${JSON.stringify(selector)})`;
    for (let tries = 0; ; tries++) {
      if (tries === 5) throw new Error(`could not type into ${selector}`);
      await evaluate(id, `void (${field}.value = '')`);
      await tapField(id, selector);
      await pause(1000);
      shell('input', 'text', value);
      await pause(1000);
      if ((await evaluate<string>(id, `${field}.value`)) === value) break;
    }
  }
}

/** Taps the field `selector`, so autofill offers its list, then the list. */
export async function tapAutofill(id: string, selector: string): Promise<void> {
  await tapField(id, selector);
  for (let i = 0; i < 10; i++) {
    await pause(1000);
    const frame = /Autofill UI\}:[\s\S]*?frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(
      shell('dumpsys', 'window', 'windows'),
    );
    if (frame) {
      const [, x1 = '0', y1 = '0', x2 = '0', y2 = '0'] = frame;
      shell(
        'input',
        'tap',
        String(Math.round((Number(x1) + Number(x2)) / 2)),
        String(Math.round((Number(y1) + Number(y2)) / 2)),
      );
      return;
    }
  }
  throw new Error('autofill offered no list');
}

export async function closeTab(id: string): Promise<void> {
  await fetch(`http://127.0.0.1:${String(PORT)}/json/close/${id}`, {
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
  adb('forward', '--remove', `tcp:${String(PORT)}`);
}
