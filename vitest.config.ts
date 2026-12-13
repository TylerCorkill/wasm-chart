import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The parity test builds and packs both packages: it runs as `pnpm --filter wasmchart-conformance test:parity`.
    exclude: ['**/node_modules/**', 'packages/conformance/tests/api-parity.test.ts', 'packages/vite-plugin/tests/**'],
    include: ['packages/*/tests/**/*.test.ts', 'scripts/**/*.test.mjs', 'bench/*/tests/**/*.test.ts'],
  },
});
