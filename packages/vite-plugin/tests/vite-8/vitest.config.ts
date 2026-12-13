import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The test files are shared by every supported Vite major (../shared). `vite` must resolve to THIS
// workspace's Vite, not the one next to the shared files, so it is aliased to the entry found from here.
export default defineConfig({
  resolve: { alias: { vite: fileURLToPath(import.meta.resolve('vite')) } },
  test: {
    include: ['../shared/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
