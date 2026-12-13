import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InlineConfig } from 'vite';
import wasmchart, { type WasmchartPluginOptions } from '../../dist/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..');

export type Pkg = 'canvas' | 'gpu';

export interface FixtureOptions {
  /** Which package the fixture's `@wasmchart/canvas` imports resolve to. Default: `WASMCHART_FIXTURE_PKG` or canvas. */
  pkg?: Pkg;
  /** `false`: no plugin. Otherwise the plugin, with these options. Default: the plugin with no options. */
  plugin?: false | WasmchartPluginOptions;
}

/**
 * The Vite config shared by the fixtures. The fixtures have no `package.json`: `root` is the fixture
 * directory and the package imports are aliased to the built entries of the workspace packages, by
 * absolute path. The plugin is loaded from `dist` by relative path.
 */
export function fixtureConfig(name: string, options: FixtureOptions = {}): InlineConfig {
  const pkg = options.pkg ?? (process.env.WASMCHART_FIXTURE_PKG === 'gpu' ? 'gpu' : 'canvas');
  const dist = join(repoRoot, 'packages', pkg, 'dist');
  return {
    root: join(here, name),
    resolve: {
      alias: [
        { find: /^@wasmchart\/canvas\/auto$/, replacement: join(dist, 'auto.js') },
        { find: /^@wasmchart\/canvas$/, replacement: join(dist, 'index.js') },
      ],
    },
    plugins: options.plugin === false ? [] : [wasmchart(options.plugin)],
    build: { emptyOutDir: true },
  };
}
