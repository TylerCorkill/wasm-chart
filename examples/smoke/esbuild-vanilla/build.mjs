import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
// #region import
import wasmchart from '@wasmchart/esbuild-plugin';
// #endregion import

const dir = dirname(fileURLToPath(import.meta.url));
// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

const pickCharts = {
  name: 'pick-charts',
  setup(b) {
    b.onResolve({ filter: /^\.\/charts$/ }, () => ({ path: join(dir, 'src', charts) }));
  },
};

await build({
  absWorkingDir: dir,
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: true,
  outdir: 'dist',
  logLevel: 'info',
  // #region plugin
  plugins: [pickCharts, wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })],
  // #endregion plugin
});
mkdirSync(join(dir, 'dist'), { recursive: true });
copyFileSync(join(dir, 'index.html'), join(dir, 'dist', 'index.html'));
