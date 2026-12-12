import { defineConfig } from 'vite';

export default defineConfig({
  // Pre-bundling would move the packages and break `new URL('./<pkg>.wasm', import.meta.url)`.
  optimizeDeps: { exclude: ['@wasmchart/canvas', '@wasmchart/gpu'] },
});
