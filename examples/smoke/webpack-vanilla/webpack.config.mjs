import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// #region import
import WasmchartPlugin from '@wasmchart/webpack-plugin';
// #endregion import

const dir = dirname(fileURLToPath(import.meta.url));
// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

export default {
  mode: 'production',
  context: dir,
  entry: './src/main.ts',
  output: { path: join(dir, 'dist'), filename: 'main.js', clean: true },
  resolve: { extensions: ['.ts', '.js'], alias: { './charts$': join(dir, 'src', charts) } },
  module: { rules: [{ test: /\.ts$/, loader: 'ts-loader', options: { transpileOnly: true } }] },
  performance: false,
  plugins: [
    // #region plugin
    new WasmchartPlugin({ enabled: process.env.SMOKE_TRIM !== 'off' }),
    // #endregion plugin
    {
      // Copies index.html to the output.
      apply(compiler) {
        const { RawSource } = compiler.webpack.sources;
        compiler.hooks.thisCompilation.tap('copy-index-html', (compilation) => {
          compilation.hooks.processAssets.tap(
            { name: 'copy-index-html', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
            () => compilation.emitAsset('index.html', new RawSource(readFileSync(join(dir, 'index.html'), 'utf8'))),
          );
        });
      },
    },
  ],
};
