import type { Options } from 'tsup';

/** Shared tsup options for the published packages (@wasmchart/canvas, @wasmchart/gpu). */
export function makeConfig(pkg: 'canvas' | 'gpu'): Options {
  void pkg;
  return {
    entry: { index: 'src/index.ts', element: 'src/element.ts', auto: 'src/auto.ts' },
    format: ['esm'],
    target: 'es2022',
    platform: 'neutral',
    splitting: true,
    clean: true,
    sourcemap: true,
    minify: false,
    // @wasmchart/api is private and never published, so it is bundled into each package.
    noExternal: ['@wasmchart/api'],
    dts: { resolve: ['@wasmchart/api'] },
  };
}
