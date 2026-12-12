import { defineConfig } from 'tsup';

// Consumers (the Vite, webpack and Next plugins and the CLI) bundle this package with
// `noExternal`; `binaryen` stays external and is a dependency of each consumer at the same pin.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  target: 'es2022',
  platform: 'node',
  clean: true,
  sourcemap: true,
  minify: false,
  dts: { resolve: true },
});
