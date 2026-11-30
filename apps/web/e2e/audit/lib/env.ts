// Where the screen audit reads and writes, and the four runs (see seed.setup.ts).

import { fileURLToPath } from 'node:url';

/** apps/web/. */
const WEB = fileURLToPath(new URL('../../../', import.meta.url));

/** The capture: `<run>/<state>-<theme>.png`, `checks.jsonl`, `skips.jsonl` and `sheets/`. */
export const OUT = `${WEB}test-results/audit/`;
/** The states the seed saves (`storageState` with IndexedDB) and the files the runs feed on. */
export const SEED = `${WEB}test-results/audit-seed/`;
/** Screenshots of the pages of a failed part, with AUDIT_DEBUG=1. */
export const DEBUG = `${WEB}test-results/audit-debug/`;
/** The prototype's artboards, `<theme>/<Artboard>.png`. */
export const PROTOTYPES = fileURLToPath(
  new URL('../../../../../docs/prototypes/phase-11/', import.meta.url),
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
];

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const PASSWORD_A = 'quartz-lantern-velvet-harbor-9214';
export const PASSWORD_B = 'meadow-copper-signal-anchor-3071';
/** The RFC 6238 test key in base32: a made-up account. */
export const TOTP =
  'otpauth://totp/GitHub:ana.lima?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub';
