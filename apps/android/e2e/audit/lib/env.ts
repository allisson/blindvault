// Where the Android app's screen audit writes, and its two runs (see capture.audit.ts).

import { fileURLToPath } from 'node:url';

/** apps/android/. */
const ANDROID = fileURLToPath(new URL('../../../', import.meta.url));

/** The capture: `<run>/<state>-<theme>.png`, `checks.jsonl`, `skips.jsonl` and `sheets/`. */
export const OUT = `${ANDROID}audit-results/capture/`;
/** Screenshots of the app's windows when a part fails, with AUDIT_DEBUG=1. */
export const DEBUG = `${ANDROID}audit-results/debug/`;
/** The prototypes' artboards, `<theme>/<Artboard>.png`: Phase 13's in place of Phase 11's of that name. */
export const PROTOTYPES = ['phase-13', 'phase-11'].map((phase) =>
  fileURLToPath(new URL(`../../../../../docs/prototypes/${phase}/`, import.meta.url)),
);
/** The debug build `assembleDebug` writes, another package than the release (android.md §2). */
export const APK = `${ANDROID}app/build/outputs/apk/debug/app-debug.apk`;

export type Language = 'en' | 'pt-BR';

export interface Run {
  readonly name: string;
  readonly language: Language;
}

export const RUNS: readonly Run[] = [
  { name: 'a54-en', language: 'en' },
  { name: 'a54-pt', language: 'pt-BR' },
];

/** The states captured in English only (see the web's sheets.ts). */
export const ONLY: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  [
    'about',
    'auto-devices',
    'auto-ended',
    'auto-live',
    'backup',
    'biometric-on',
    'biometric-setup',
    'create-confirm',
    'create-password',
    'create-phrase',
    'devices',
    'editor',
    'favorites-none',
    'import',
    'item',
    'locking',
    'provider-cards-none',
    'provider-identities-none',
    'ready',
    'relay-card-off',
    'relay-card-on',
    'relay-empty',
    'relay-filled',
    'relay-refused',
    'settings',
    'start',
    'this-device',
    'unlock-biometric',
    'unlock-wrong',
    'vault',
  ].map((state) => [state, ['a54-en']]),
);

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const PASSWORD = 'quartz-lantern-velvet-harbor-9214';
/** The demo login the-internet.herokuapp.com publishes on its own login page. */
export const FILL_SITE = 'https://the-internet.herokuapp.com';
export const FILL_USER = 'tomsmith';
export const FILL_PASSWORD = 'SuperSecretPassword!';
