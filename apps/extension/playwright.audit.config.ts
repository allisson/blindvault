import { defineConfig } from '@playwright/test';

import { RUNS } from './e2e/audit/lib/env';

// The extension's screen audit (e2e/audit/, see capture.audit.ts): each project drives its own
// browser, Chrome through Playwright or Firefox through Marionette, and `sheets` lays their PNGs
// side by side once the four are done.
export default defineConfig({
  testDir: './e2e/audit',
  outputDir: 'test-results/audit-run',
  retries: 0,
  workers: 4,
  fullyParallel: true,
  timeout: 900_000,
  reporter: 'list',
  projects: [
    ...RUNS.map((run) => ({
      name: run.name,
      testMatch: 'capture.audit.ts',
    })),
    {
      name: 'sheets',
      dependencies: RUNS.map((run) => run.name),
      testMatch: 'sheets.audit.ts',
    },
  ],
});
