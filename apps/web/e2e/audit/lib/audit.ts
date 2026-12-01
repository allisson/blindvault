// The audit's frame: a `test` whose `open` makes a page from a saved state, `snap`, which takes a
// state's two PNGs, runs axe and the DOM checks and appends their result to checks.jsonl, and
// `attempt`, which turns a state that cannot be reached into a line of skips.jsonl instead of a
// failure. Nothing here asserts what a screen looks like (see seed.setup.ts).

import { appendFileSync, mkdirSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

import AxeBuilder from '@axe-core/playwright';
import { type BrowserContext, type Frame, type Page, test as base, expect } from '@playwright/test';

import { TAGS } from '../../axe';
import { DEBUG, OUT, RUNS, SEED, THEMES } from './env';
import { setLanguage } from './i18n';

const current = { run: '', snapped: new Set<string>(), pages: [] as Page[] };

export interface OpenOptions {
  /** Do not load `/`. */
  readonly goto?: boolean;
  readonly userAgent?: string;
  /** Runs before the page exists: camera fakes and the like. */
  readonly prepare?: (context: BrowserContext) => Promise<void>;
}

/** A page of a new context holding the state `state` saved by the seed, or no state. */
export type Open = (state?: string, options?: OpenOptions) => Promise<Page>;

export const test = base.extend<{ open: Open }>({
  open: [
    async ({ browser }, use, testInfo) => {
      const run = RUNS.find((r) => r.name === testInfo.project.name);
      current.run = testInfo.project.name;
      current.snapped = new Set();
      current.pages = [];
      setLanguage(run?.locale === 'pt-BR' ? 'pt-BR' : 'en');
      const contexts: BrowserContext[] = [];
      await use(async (state, options = {}) => {
        const context = await browser.newContext({
          ...(state === undefined ? {} : { storageState: `${SEED}${state}.json` }),
          ...(options.userAgent === undefined ? {} : { userAgent: options.userAgent }),
        });
        contexts.push(context);
        // The clipboard write succeeds the same way every time (see axe.spec.ts).
        await context.addInitScript(() => {
          Object.defineProperty(navigator.clipboard, 'writeText', {
            value: () => Promise.resolve(),
          });
        });
        await options.prepare?.(context);
        const page = await context.newPage();
        current.pages.push(page);
        if (options.goto !== false) await page.goto('/');
        return page;
      });
      for (const context of contexts) await context.close();
    },
    { auto: true },
  ],
});

function append(file: string, line: unknown): void {
  mkdirSync(OUT, { recursive: true });
  appendFileSync(`${OUT}${file}`, `${JSON.stringify(line)}\n`);
}

/** A state a run could not reach, with why. */
export function skip(state: string, reason: string): void {
  append('skips.jsonl', { run: current.run, state, reason });
}

/**
 * Runs `fn`, which captures `states`; when it throws, each state it did not capture is logged as a
 * skip with the error, and `recover` puts the page back where the next part expects it.
 */
export async function attempt(
  states: readonly string[],
  fn: () => Promise<void>,
  recover?: () => Promise<void>,
): Promise<boolean> {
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
      .join(' | ');
    for (const state of states) {
      if (!current.snapped.has(state)) skip(state, reason.slice(0, 400));
    }
    // AUDIT_DEBUG=1 keeps what each page showed when a part failed, in audit-results/debug/.
    if (process.env.AUDIT_DEBUG) {
      mkdirSync(DEBUG, { recursive: true });
      for (const [index, page] of current.pages.entries()) {
        await page
          .screenshot({
            path: `${DEBUG}${current.run}-${states[0] ?? 'part'}-${String(index)}.png`,
          })
          .catch(() => undefined);
      }
    }
    try {
      await recover?.();
    } catch {
      // the next part reports its own states
    }
    return false;
  }
}

export interface Violation {
  readonly id: string;
  readonly impact: string | null | undefined;
  readonly targets: string[];
}

/** axe's violations on `page`, or one `axe-failed` with why it could not run. */
export async function violations(page: Page): Promise<Violation[]> {
  try {
    const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => n.target.join(' ')),
    }));
  } catch (error) {
    return [
      {
        id: 'axe-failed',
        impact: null,
        targets: [error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)],
      },
    ];
  }
}

export interface Label {
  tag: string;
  testid: string;
  text: string;
}

export interface Checks {
  overflowX: boolean;
  clipped: Label[];
  overlaps: { a: Label; b: Label; area: number }[];
}

/**
 * Runs in the page (or frame): nothing it uses is closed over, so the extension's audit also sends
 * its source to Firefox.
 */
export function domChecks(): Checks {
  const root = document.documentElement;
  const rect = (el: Element): DOMRect | undefined => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return undefined;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight)
      return undefined;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')
      return undefined;
    return r;
  };
  const label = (el: Element): Label => ({
    tag: el.tagName.toLowerCase(),
    testid: el.getAttribute('data-testid') ?? '',
    text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
  });

  const clipped: Label[] = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (clipped.length >= 60) break;
    const ownText = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
    );
    if (!ownText || !rect(el)) continue;
    const style = getComputedStyle(el);
    const clips =
      ['hidden', 'clip'].includes(style.overflowX) ||
      ['hidden', 'clip'].includes(style.overflowY) ||
      style.textOverflow === 'ellipsis';
    if (clips && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
      clipped.push(label(el));
    }
  }

  // Only what is on top where it is: an element under a dialog or a sheet is not overlapped by it.
  const candidates: { el: Element; r: DOMRect }[] = [];
  const selector =
    'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"]';
  for (const el of document.querySelectorAll(selector)) {
    const r = rect(el);
    if (!r) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && el.contains(hit)) candidates.push({ el, r });
  }
  const overlaps: Checks['overlaps'] = [];
  for (let i = 0; i < candidates.length && overlaps.length < 40; i++) {
    for (let j = i + 1; j < candidates.length && overlaps.length < 40; j++) {
      const a = candidates[i];
      const b = candidates[j];
      if (!a || !b || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const width = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const height = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (width > 0 && height > 0 && width * height > 4) {
        overlaps.push({ a: label(a.el), b: label(b.el), area: Math.round(width * height) });
      }
    }
  }
  return { overflowX: root.scrollWidth > root.clientWidth, clipped, overlaps };
}

/**
 * Captures what `page` shows now as `<run>/<state>-light.png` and `-dark.png`, with axe's
 * violations in each theme and the DOM checks, as one line of checks.jsonl. `frame` is the inner
 * frame whose theme and DOM are checked, for a screen that sits in one.
 */
export async function snap(
  page: Page,
  state: string,
  artboard?: string,
  frame?: Frame,
): Promise<void> {
  const target = frame ?? page.mainFrame();
  await target.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.mouse.move(0, 0);
  const dir = `${OUT}${current.run}/`;
  mkdirSync(dir, { recursive: true });
  const axe: Record<string, Violation[]> = { light: [], dark: [] };
  let checks: Checks = { overflowX: false, clipped: [], overlaps: [] };
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await expect(target.locator('html')).toHaveAttribute('data-theme', theme);
    await page.screenshot({ path: `${dir}${state}-${theme}.png`, animations: 'disabled' });
    axe[theme] = await violations(page);
    if (theme === 'light') checks = await target.evaluate(domChecks);
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  append('checks.jsonl', {
    run: current.run,
    state,
    artboard: artboard ?? null,
    axe,
    ...checks,
  });
  current.snapped.add(state);
}
