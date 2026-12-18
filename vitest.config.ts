import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The parity test builds and packs both packages: it runs as `pnpm --filter wasmchart-conformance test:parity`.
    // The tarball test packs every public package: it runs in release.yml with vitest.release.config.ts (WART-54).
    exclude: [
      '**/node_modules/**',
      'packages/conformance/tests/api-parity.test.ts',
      'packages/vite-plugin/tests/**',
      'scripts/release/tarballs.test.mjs',
    ],
    include: ['packages/*/tests/**/*.test.ts', 'scripts/**/*.test.mjs', 'bench/*/tests/**/*.test.ts'],
  },
});
