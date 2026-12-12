import { defineConfig } from 'tsup';

// `@wasmchart/trim` is private, so it is bundled (`noExternal`); `binaryen` stays external and is a
// dependency here at the same exact version as in `@wasmchart/trim` (C4). webpack is a peer dependency
// and is never imported at run time: `WebpackError` and friends come from `compiler.webpack`.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  target: 'es2022',
  platform: 'node',
  clean: true,
  sourcemap: true,
  minify: false,
  // The bundled trim package finds binaryen with `createRequire(import.meta.url)`.
  shims: true,
  splitting: false,
  // `require('@wasmchart/webpack-plugin')` returns the class itself (declared in `src/index.d.cts` as `export =`).
  esbuildOptions(options, { format }) {
    if (format === 'cjs') options.footer = { js: 'module.exports = module.exports.default;\nmodule.exports.default = module.exports;' };
  },
  noExternal: ['@wasmchart/trim'],
  dts: { entry: { index: 'src/index.ts' } },
});
