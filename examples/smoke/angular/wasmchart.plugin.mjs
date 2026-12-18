import { fileURLToPath } from 'node:url';
// #region import
import wasmchart from '@wasmchart/esbuild-plugin';
// #endregion import

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the trimming plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

/** Sends `import './charts'` to the chart file SMOKE_CHARTS names (src/charts.d.ts only types it for the type checker). */
const chartSwitch = {
  name: 'smoke-chart-switch',
  setup(build) {
    build.onResolve({ filter: /^\.\/charts$/ }, () => ({ path: fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) }));
  },
};

// #region plugin
export default [chartSwitch, wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })];
// #endregion plugin
