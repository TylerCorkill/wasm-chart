import { defineConfig } from 'vitest/config';

// The generator and script tests (WART-53). The Playwright specs (*.spec.ts) run through the root config.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
});
