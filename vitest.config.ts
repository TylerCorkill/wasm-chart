import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'scripts/**/*.test.mjs', 'bench/*/tests/**/*.test.ts'],
  },
});
