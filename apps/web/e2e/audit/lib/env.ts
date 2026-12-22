// Where the screen audit reads and writes, and the six runs (see seed.setup.ts).

import { fileURLToPath } from 'node:url';

/** apps/web/. */
const WEB = fileURLToPath(new URL('../../../', import.meta.url));

/** The capture: `<run>/<state>-<theme>.png`, `checks.jsonl`, `skips.jsonl` and `sheets/`. */
export const OUT = `${WEB}audit-results/capture/`;
/** The states the seed saves (`storageState` with IndexedDB) and the files the runs feed on. */
export const SEED = `${WEB}audit-results/seed/`;
/** Screenshots of the pages of a failed part, with AUDIT_DEBUG=1. */
export const DEBUG = `${WEB}audit-results/debug/`;
/** The prototypes' artboards, `<theme>/<Artboard>.png`: Phase 13's in place of Phase 11's of that name. */
export const PROTOTYPES = ['phase-13', 'phase-11'].map((phase) =>
  fileURLToPath(new URL(`../../../../../docs/prototypes/${phase}/`, import.meta.url)),
);

export const HEIGHT = 900;

export interface Run {
  readonly name: string;
  readonly width: number;
  readonly locale: 'en-US' | 'pt-BR';
}

export const RUNS: readonly Run[] = [
  { name: 'en-375', width: 375, locale: 'en-US' },
  { name: 'en-800', width: 800, locale: 'en-US' },
  { name: 'en-1280', width: 1280, locale: 'en-US' },
  { name: 'pt-375', width: 375, locale: 'pt-BR' },
  // The canvas is in Portuguese: its wider artboards are compared in it too (D368).
  { name: 'pt-800', width: 800, locale: 'pt-BR' },
  { name: 'pt-1280', width: 1280, locale: 'pt-BR' },
];

/** The states only some layouts have, with the runs that show them (see sheets.ts). */
export const ONLY: Readonly<Record<string, readonly string[]>> = {
  'tablet-drawer': ['en-800', 'pt-800'],
  'type-filter': ['en-375', 'en-800', 'pt-375', 'pt-800'],
  'folder-sheet': ['en-375', 'pt-375'],
  'favorites-none': ['en-375', 'pt-375'],
};

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const PASSWORD_A = 'quartz-lantern-velvet-harbor-9214';
export const PASSWORD_B = 'meadow-copper-signal-anchor-3071';
/** The RFC 6238 test key in base32: a made-up account. */
export const TOTP =
  'otpauth://totp/GitHub:ana.lima?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub';
