import { defineConfig } from '@playwright/test';

// The Android app's screen audit (e2e/audit/, see capture.audit.ts): `a54` drives the connected A54
// through both runs, one after the other, and `sheets` lays their PNGs side by side once it is done.
export default defineConfig({
  testDir: './e2e/audit',
  outputDir: 'test-results/audit-run',
  retries: 0,
  workers: 4,
  fullyParallel: true,
  timeout: 10_800_000,
  reporter: 'list',
  projects: [
    { name: 'a54', testMatch: 'capture.audit.ts' },
    { name: 'sheets', dependencies: ['a54'], testMatch: 'sheets.audit.ts' },
  ],
});
