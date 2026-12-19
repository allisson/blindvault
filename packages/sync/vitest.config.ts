import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // connection.ts needs a browser's WebRTC: the Playwright tests in e2e/ cover it. websocket.ts
      // only wraps the browser's WebSocket; the adapters run over an injected one in the unit tests.
      exclude: ['src/**/*.test.ts', 'src/index.ts', 'src/connection.ts', 'src/websocket.ts'],
      thresholds: { lines: 95, functions: 95, branches: 95, statements: 95 },
    },
  },
});
