import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The webpack config shared by the fixtures (WART-45). A fixture config is `makeConfig(import.meta.url)`; webpack calls
 * it with `--env`, the tests with `{ CHART_PKG }`. Fixture sources import `@wasmchart/canvas`, aliased to
 * `@wasmchart/${CHART_PKG}` (`canvas` by default, or `gpu`). The plugin is not added here: the tests add it.
 */
export function makeConfig(metaUrl) {
  const dir = dirname(fileURLToPath(metaUrl));
  return (env = {}) => {
    const pkg = env.CHART_PKG ?? process.env.CHART_PKG ?? 'canvas';
    return {
      mode: 'production',
      context: dir,
      entry: './src/index.js',
      output: { path: join(dir, 'dist'), filename: 'main.js' },
      resolve: { alias: { '@wasmchart/canvas': `@wasmchart/${pkg}` } },
      performance: false,
      plugins: [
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
  };
}
