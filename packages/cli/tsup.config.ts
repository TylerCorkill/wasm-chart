import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// `@wasmchart/trim` is private, so it is bundled (`noExternal`); `binaryen` stays external and is a
// dependency here at the same exact version as in `@wasmchart/trim`.
export default defineConfig({
  entry: { cli: 'src/cli.ts' },
  format: ['esm'],
  target: 'es2022',
  platform: 'node',
  clean: true,
  sourcemap: true,
  minify: false,
  noExternal: ['@wasmchart/trim'],
  define: { __CLI_VERSION__: JSON.stringify(version) },
});
