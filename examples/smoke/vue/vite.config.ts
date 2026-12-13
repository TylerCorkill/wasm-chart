import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import wasmchart from '@wasmchart/vite-plugin';

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

export default defineConfig({
  resolve: { alias: { './charts': fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) } },
  plugins: [
    vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'wasm-chart' } } }),
    wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' }),
  ],
});
