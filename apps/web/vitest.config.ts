import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The QR reader's WASM (src/app/qr.test.ts) and Bitwarden's real zip (src/app/import.test.ts),
  // loaded `?inline` by their tests.
  assetsInclude: ['**/*.wasm', '**/*.zip'],
  test: {
    include: ['src/**/*.test.ts', 'build/**/*.test.ts', 'e2e/audit/lib/*.test.ts'],
    environment: 'node',
    // The contrast test reads the tokens as text (src/ui/contrast.test.ts, D231).
    css: { include: [/src\/index\.css/] },
  },
});
