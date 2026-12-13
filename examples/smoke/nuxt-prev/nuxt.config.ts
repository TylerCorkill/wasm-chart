import { fileURLToPath } from 'node:url';
import wasmchart from '@wasmchart/vite-plugin';
import { defineNuxtConfig } from 'nuxt/config';

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  srcDir: 'src',
  devtools: { enabled: false },
  telemetry: false,
  app: { head: { link: [{ rel: 'icon', href: 'data:,' }] } },
  vue: { compilerOptions: { isCustomElement: (tag) => tag === 'wasm-chart' } },
  vite: {
    resolve: { alias: { './charts': fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) } },
    plugins: [wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })],
  },
});
