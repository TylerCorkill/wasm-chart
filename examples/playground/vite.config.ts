import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true },
  // Pre-bundling would move the packages and break `new URL('./<pkg>.wasm', import.meta.url)`.
  optimizeDeps: { exclude: ['@wasmchart/canvas', '@wasmchart/gpu'] },
});
