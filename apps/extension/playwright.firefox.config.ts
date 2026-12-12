import { defineConfig } from '@playwright/test';

// The extension in Firefox (e2e/firefox/, D346): Playwright runs the tests, and each drives its own
// Firefox through Marionette (e2e/audit/lib/firefox.ts). One worker: the driver's Marionette ports
// are counted in one process.
export default defineConfig({
  testDir: './e2e/firefox',
  testMatch: '*.firefox.ts',
  outputDir: 'test-results/firefox',
  retries: 0,
  workers: 1,
  reporter: 'list',
});
