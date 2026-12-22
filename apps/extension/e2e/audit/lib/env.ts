// Where the extension's screen audit writes, its four runs and the sizes of its three surfaces (see
// capture.audit.ts).

import { fileURLToPath } from 'node:url';

/** apps/extension/. */
const EXTENSION = fileURLToPath(new URL('../../../', import.meta.url));

/** The capture: `<run>/<state>-<theme>.png`, `checks.jsonl`, `skips.jsonl` and `sheets/`. */
export const OUT = `${EXTENSION}audit-results/capture/`;
/** Screenshots of the tabs of a failed part, with AUDIT_DEBUG=1. */
export const DEBUG = `${EXTENSION}audit-results/debug/`;
/** The prototypes' artboards, `<theme>/<Artboard>.png`: Phase 13's in place of Phase 11's of that name. */
export const PROTOTYPES = ['phase-13', 'phase-11'].map((phase) =>
  fileURLToPath(new URL(`../../../../../docs/prototypes/${phase}/`, import.meta.url)),
);
/** The unpacked packages `pnpm build` writes. */
export const PACKAGES = {
  chrome: `${EXTENSION}dist/chrome`,
  firefox: `${EXTENSION}dist/firefox`,
} as const;

export type Browser = keyof typeof PACKAGES;
export type Language = 'en' | 'pt-BR';

export interface Run {
  readonly name: string;
  readonly browser: Browser;
  readonly language: Language;
}

export const RUNS: readonly Run[] = [
  { name: 'chrome-en', browser: 'chrome', language: 'en' },
  { name: 'chrome-pt', browser: 'chrome', language: 'pt-BR' },
  { name: 'firefox-en', browser: 'firefox', language: 'en' },
  { name: 'firefox-pt', browser: 'firefox', language: 'pt-BR' },
];

/** The states only some runs show: none here (see the web's sheets.ts). */
export const ONLY: Readonly<Record<string, readonly string[]>> = {};

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The popup's `w-80` column, at the browsers' tallest popup. */
export const POPUP: Size = { width: 320, height: 600 };
/** The confirmation window as `passkey-browser.ts` opens it. */
export const CONFIRM: Size = { width: 420, height: 640 };
/** The extension's tab: the session host. */
export const HOST: Size = { width: 1280, height: 800 };

export const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
export const SECRET = 'Tulip-Orbit-5528-Granite';
/** Resolved to this computer by each browser (see site.ts). */
export const SITE_HOST = 'site.test';
export const FRAME_HOST = 'ads.test';
