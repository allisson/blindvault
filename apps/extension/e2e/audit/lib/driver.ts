// What the extension's audit asks of a browser, so one script (capture.audit.ts) runs in Chrome
// through Playwright and in Firefox through Marionette, which alone opens a `moz-extension:` page:
// tabs and windows, a few DOM actions by selector, a script in the page, and `snap`. A selector is
// CSS, or XPath after `xpath=` as Playwright reads it. Also where the runs append their results.

import { appendFileSync, mkdirSync } from 'node:fs';

import { type Checks, type Violation } from '../../../../web/e2e/audit/lib/audit';
import { variants } from '../../../../web/e2e/audit/lib/i18n';
import { OUT, type Size, type Theme } from './env';

/** A tab or a window of the browser. */
export interface Tab {
  readonly id: string;
}

/** What one theme of a capture found. */
export interface Shot {
  readonly violations: Violation[];
  /** Taken in the light theme only. */
  readonly checks?: Checks;
}

export interface Driver {
  /** An extension page's URL, `popup.html` and the like. */
  page(path: string): string;
  /** A new tab in front, at `url`. */
  open(url: string): Promise<Tab>;
  /**
   * A new tab at `url`, loaded while `active` stays the active tab, then brought in front: the
   * popup reads the active tab when it loads.
   */
  openBehind(url: string, active: Tab): Promise<Tab>;
  /** The window an extension page opens next, at a URL containing `path`; call before the cause. */
  nextWindow(path: string): () => Promise<Tab>;
  reload(tab: Tab): Promise<void>;
  close(tab: Tab): Promise<void>;
  /** The visible elements `selector` finds, at once. */
  count(tab: Tab, selector: string): Promise<number>;
  click(tab: Tab, selector: string): Promise<void>;
  /** Replaces the value of the first visible field `selector` finds, as typing does. */
  fill(tab: Tab, selector: string, text: string): Promise<void>;
  /** Runs `fn` with `args` in the page; `fn` closes over nothing. */
  run<T>(tab: Tab, fn: (...args: never[]) => T | Promise<T>, ...args: unknown[]): Promise<T>;
  /** Sizes the tab's view, takes `file` in `theme` and checks it. */
  shoot(tab: Tab, size: Size, theme: Theme, file: string, checks: boolean): Promise<Shot>;
  /** Saves what the tab shows to `file`, as it is. */
  debug(tab: Tab, file: string): Promise<void>;
  quit(): Promise<void>;
}

/** The element whose `data-testid` is `id`. */
export const tid = (id: string): string => `[data-testid="${id}"]`;

function literal(text: string): string {
  if (!text.includes("'")) return `'${text}'`;
  return `concat(${text
    .split("'")
    .map((part) => `'${part}'`)
    .join(`, "'", `)})`;
}

/**
 * A button named `en` in the run's language, inside the element whose test id is `within` if given:
 * its whole text, a text of its own, its label, its tooltip (an icon button), or the element that
 * labels it (a start card's title).
 */
export function button(en: string, within?: string): string {
  const tests = variants(en).flatMap((text) => {
    const l = literal(text);
    return [
      `normalize-space(.)=${l}`,
      `.//*[normalize-space(text())=${l}]`,
      `@aria-label=${l}`,
      `@title=${l}`,
      `@aria-labelledby=//*[normalize-space(.)=${l}]/@id`,
    ];
  });
  const scope = within === undefined ? '' : `//*[@data-testid=${literal(within)}]`;
  return `xpath=${scope}//button[${tests.join(' or ')}]`;
}

/** Back, which names the screen it returns to on a desktop (D317). */
export function back(): string {
  const tests = variants('Back').flatMap((text) => {
    const l = literal(text);
    return [`starts-with(normalize-space(.), ${l})`, `starts-with(@aria-label, ${l})`];
  });
  return `xpath=//button[${tests.join(' or ')}]`;
}

/** An element whose own text is `en`, in the run's language. */
export function text(en: string): string {
  const tests = variants(en).map((t) => `normalize-space(text())=${literal(t)}`);
  return `xpath=//*[${tests.join(' or ')}]`;
}

export async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits until `selector` shows in `tab`. */
export async function waitFor(
  d: Driver,
  tab: Tab,
  selector: string,
  timeout = 30_000,
): Promise<void> {
  const end = Date.now() + timeout;
  while ((await d.count(tab, selector)) === 0) {
    if (Date.now() > end) throw new Error(`not shown: ${selector}`);
    await pause(200);
  }
}

/** Waits until `selector` no longer shows in `tab`. */
export async function waitGone(
  d: Driver,
  tab: Tab,
  selector: string,
  timeout = 30_000,
): Promise<void> {
  const end = Date.now() + timeout;
  while ((await d.count(tab, selector)) > 0) {
    if (Date.now() > end) throw new Error(`still shown: ${selector}`);
    await pause(200);
  }
}

/** Polls `check` until it answers true. */
export async function until(
  check: () => Promise<boolean>,
  what: string,
  timeout = 30_000,
): Promise<void> {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await pause(250);
  }
}

export function append(file: string, line: unknown): void {
  mkdirSync(OUT, { recursive: true });
  appendFileSync(`${OUT}${file}`, `${JSON.stringify(line)}\n`);
}
