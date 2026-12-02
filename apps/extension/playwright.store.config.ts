import { defineConfig } from '@playwright/test';

import base from './playwright.config';

// The store listings' images (e2e/store-screenshots.spec.ts), on Chromium with the unpacked package.
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: 'store-screenshots.spec.ts',
  outputDir: 'test-results/store',
  retries: 0,
  reporter: 'list',
});
