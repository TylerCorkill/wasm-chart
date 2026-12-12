import { defineConfig } from 'tsup';

// `@wasmchart/trim` is private, so it is bundled (`noExternal`); `binaryen` stays external and is a
// dependency here at the same exact version as in `@wasmchart/trim`. The plugin imports only the
// *types* of esbuild, so esbuild is not needed at run time by this file.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  target: 'es2022',
  platform: 'node',
  clean: true,
  sourcemap: true,
  minify: false,
  noExternal: ['@wasmchart/trim'],
  dts: true,
});
