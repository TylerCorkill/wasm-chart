import { defineConfig } from 'vitest/config';

// The tarball test builds and packs every public package: it runs only in release.yml (WART-54),
// via `pnpm vitest run --config vitest.release.config.ts`. The root config excludes it.
export default defineConfig({
  test: {
    include: ['scripts/release/tarballs.test.mjs'],
    testTimeout: 300000,
    hookTimeout: 300000,
  },
});
