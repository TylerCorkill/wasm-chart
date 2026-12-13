import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
// #region import
import wasmchart from '@wasmchart/vite-plugin';
// #endregion import

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

export default defineConfig({
  resolve: { alias: { './charts': fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) } },
  // #region plugin
  plugins: [wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })],
  // #endregion plugin
});
