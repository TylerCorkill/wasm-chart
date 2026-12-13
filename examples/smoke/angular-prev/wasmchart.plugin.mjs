import { fileURLToPath } from 'node:url';
import wasmchart from '@wasmchart/esbuild-plugin';

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the trimming plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

/** Sends `import './charts'` to the chart file SMOKE_CHARTS names (src/charts.d.ts only types it for the type checker). */
const chartSwitch = {
  name: 'smoke-chart-switch',
  setup(build) {
    build.onResolve({ filter: /^\.\/charts$/ }, () => ({ path: fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) }));
  },
};

export default [chartSwitch, wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })];
