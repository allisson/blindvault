import { defineConfig, devices } from '@playwright/test';

import { HEIGHT, RUNS } from './e2e/audit/lib/env';
import base, { PAIRING_URL } from './playwright.config';

// The screen audit's capture (e2e/audit/, see seed.setup.ts), on Chromium with the main suite's
// servers and its fake camera. Every project opens the build on 127.0.0.1, where pairing works.
// `seed` makes the vault the four runs open copies of, and `sheets` lays their PNGs side by side
// once the four are done.
const chromium = {
  ...devices['Desktop Chrome'],
  baseURL: PAIRING_URL,
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
};

export default defineConfig({
  ...base,
  testIgnore: [],
  outputDir: 'test-results/audit-run',
  retries: 0,
  workers: 4,
  fullyParallel: true,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  use: { baseURL: PAIRING_URL, trace: 'off', actionTimeout: 30_000, navigationTimeout: 60_000 },
  projects: [
    {
      name: 'seed',
      testMatch: '**/audit/seed.setup.ts',
      use: { ...chromium, locale: 'en-US', viewport: { width: 1280, height: HEIGHT } },
    },
    ...RUNS.map((run) => ({
      name: run.name,
      dependencies: ['seed'],
      testMatch: '**/audit/*.audit.ts',
      testIgnore: '**/audit/sheets.audit.ts',
      use: {
        ...chromium,
        locale: run.locale,
        viewport: { width: run.width, height: HEIGHT },
        reducedMotion: 'reduce' as const,
        colorScheme: 'light' as const,
      },
    })),
    {
      name: 'sheets',
      dependencies: RUNS.map((run) => run.name),
      testMatch: '**/audit/sheets.audit.ts',
      use: { ...chromium, locale: 'en-US', viewport: { width: 1280, height: HEIGHT } },
    },
  ],
});
