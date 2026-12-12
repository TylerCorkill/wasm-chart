import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export default defineConfig({
  // `?fixture=` (WART-22) reads the test glue and scene fixtures from the repo root.
  server: { port: 5173, strictPort: true, fs: { allow: [repoRoot] } },
  define: { __REPO_ROOT__: JSON.stringify(repoRoot) },
  // Pre-bundling would move the packages and break `new URL('./<pkg>.wasm', import.meta.url)`.
  optimizeDeps: { exclude: ['@wasmchart/canvas', '@wasmchart/gpu'] },
});
