import { defineConfig } from 'vite';

export default defineConfig({
  // Pre-bundling would break the packages' `new URL('./<pkg>.wasm', import.meta.url)` asset.
  optimizeDeps: { exclude: ['@wasmchart/canvas', '@wasmchart/gpu'] },
  preview: { port: 4173, strictPort: true },
});
