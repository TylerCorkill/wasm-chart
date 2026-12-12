import { defineConfig } from 'vitest/config';

// The API parity test builds and packs both packages, so it has its own run (`test:parity`)
// and is left out of the root `pnpm test` (see the root vitest.config.ts).
export default defineConfig({
  test: {
    include: ['packages/conformance/tests/api-parity.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
