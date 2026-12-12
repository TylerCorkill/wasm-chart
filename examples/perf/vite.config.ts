import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// The perf page (WART-32) imports the test glue and wasm of the conformance package
// (`pnpm build:wasm:test`) and the shared generator from `tests/fixtures`, so the dev server
// may read the whole repo. Runs always use `vite build` + `vite preview` (never the dev server).
export default defineConfig({
  server: { fs: { allow: [repoRoot] } },
  build: { target: 'es2022' },
});
