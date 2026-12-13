# @wasmchart/esbuild-plugin

An esbuild plugin that removes the charts your bundle does not use from wasm-chart's wasm and ships the result. esbuild does not copy `new URL('./canvas.wasm', import.meta.url)` assets on its own, so the plugin also copies the wasm to the output directory, under a content-hashed name, and points the bundle at it.

Works with `@wasmchart/canvas` and `@wasmchart/gpu`, and inside Angular CLI apps through `@angular-builders/custom-esbuild`.

```sh
npm install --save-dev @wasmchart/esbuild-plugin esbuild
```

`esbuild` is a peer dependency: the latest `0.x` minor and the one before it (`^0.27.0 || ^0.28.0`). The plugin brings its own `binaryen`, the tool that does the trimming.

## esbuild

```js
import { build } from 'esbuild';
import wasmchart from '@wasmchart/esbuild-plugin';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'esm',
  outdir: 'dist',
  plugins: [wasmchart()],
});
```

Output must be `format: 'esm'`. With any other format the plugin prints `[wasmchart] trimming skipped: format must be "esm"` once, leaves the output alone, and the build passes.

Register only the charts you use, so the others can be removed:

```ts
import { createChart, line, register } from '@wasmchart/canvas';

register(line); // the histogram code is removed from the wasm
createChart(document.getElementById('chart')!, { type: 'line', /* … */ });
```

`dist/` then holds `main.js` and `canvas-<hash>.wasm` (`gpu-<hash>.wasm` for `@wasmchart/gpu`), with the bundle's `new URL('./canvas-<hash>.wasm', import.meta.url)` updated. Host both files together. `import '@wasmchart/canvas/auto'` registers every chart, so nothing is removed; the wasm is still copied.

### Options

```ts
wasmchart(options?: { enabled?: boolean; verbose?: boolean })
```

| Option | Default | |
|---|---|---|
| `enabled` | `true` | `false` skips trimming but still copies the untouched wasm under its hashed name |
| `verbose` | `false` | one line per wasm, e.g. `[wasmchart] trimmed canvas.wasm 412 KB → 301 KB (gzip 141 KB → 104 KB), removed histogram_build` (KB = 1024 bytes) |

### What it does

When the build ends (`onEnd`, including rebuilds), if there are no errors:

1. It reads every JS output and finds `new URL('…canvas.wasm', import.meta.url)` and `…gpu.wasm` references, minified or not. No reference: it does nothing and prints nothing.
2. It finds the used charts: every `wasmchart:chart:<type>` marker in all the JS outputs together, one set for the whole build.
3. It resolves `@wasmchart/<pkg>/<pkg>.wasm` from the build's working directory (through the other plugins' `onResolve` hooks too), removes the unused `<chart>_build` exports and the code only they reach, and writes `<pkg>-<hash>.wasm` into every directory that holds a JS file referencing it.
4. It replaces the file name in those JS files (the directory part of the URL is kept).

Anything that goes wrong (the wasm cannot be resolved, it is not valid wasm, Binaryen fails) prints `[wasmchart] trimming skipped: <message>`, ships the untrimmed wasm under its hashed name where it can, and the build passes. Source maps and the metafile are not updated after the file name is replaced.

`outdir` and `outfile` are both supported (with `outfile` the wasm goes beside the JS file); only `outdir` is tested. `write: false` builds get the wasm and the rewritten JS in `result.outputFiles`. Watch and serve are neither tested nor documented.

## Angular

Angular CLI's default builder takes no plugins. `@angular-builders/custom-esbuild` (same major as Angular) runs the same esbuild-based builder with plugins.

```sh
ng add @angular-builders/custom-esbuild   # or install it and edit angular.json by hand
npm install @wasmchart/canvas
npm install --save-dev @wasmchart/esbuild-plugin
```

`angular.json`:

```json
"build": {
  "builder": "@angular-builders/custom-esbuild:application",
  "options": {
    "outputPath": "dist/app",
    "plugins": ["./wasmchart.plugin.mjs"]
  }
}
```

`wasmchart.plugin.mjs`, next to `angular.json`:

```js
import wasmchart from '@wasmchart/esbuild-plugin';

export default wasmchart();
```

Use `export default [wasmchart()]` if your builder major wants an array.

`src/main.ts` registers the chart types the app uses and defines the `<wasm-chart>` element (`@wasmchart/canvas/element` defines it without registering any chart):

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import { line, register } from '@wasmchart/canvas';
import '@wasmchart/canvas/element';
import { App } from './app/app';

register(line);
bootstrapApplication(App);
```

`<wasm-chart>` is not an Angular component, so the component that uses it needs `CUSTOM_ELEMENTS_SCHEMA`; set the chart with a property binding and give the element a size:

```ts
import { CUSTOM_ELEMENTS_SCHEMA, Component } from '@angular/core';

@Component({
  selector: 'app-root',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<wasm-chart [spec]="spec" style="display: block; width: 640px; height: 400px"></wasm-chart>`,
})
export class App {
  spec = { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series: [/* … */] };
}
```

`ng build` (production) then writes exactly one `canvas-<hash>.wasm` into `dist/app/browser`, next to the hashed `main-*.js`. The plugin works through the builder's `onEnd` result: it needs no Angular-specific hook, and Angular's own copy of the wasm does not exist (the builder leaves `new URL(…, import.meta.url)` alone), so nothing has to be deleted. If a builder version hands `onEnd` neither `outputFiles` nor a `metafile`, the plugin reads the JS files from the output directory instead.

Tested with Angular 22 and 21 (`@angular-builders/custom-esbuild` 22.0.1 and 21.1.0).

## Development

- `pnpm --filter @wasmchart/esbuild-plugin test`: the plain esbuild tests against both esbuild versions (the pnpm aliases `esbuild-latest` and `esbuild-prev`). Locally the `pretest` script runs `pnpm -w build`; in CI the job only builds the plugin on top of the downloaded `dist/` artifacts.
- `pnpm --filter @wasmchart/esbuild-plugin test:angular`: builds the plugin, runs the production `ng build` of `tests/fixtures/angular-{21,22}-line-only` (each with `--base-href /angular-<major>-line-only/dist/app/browser/`), and one Playwright run (`chromium-webgl2`, port 4178) that checks the wasm and draws the chart.
- The plain fixtures are also built by the Playwright `globalSetup` (`tests/browser/global-setup.ts`) into `tests/fixtures/<name>/dist-pw/` and served on port 4177 by the root `webServer`; `tests/browser/plain.spec.ts` checks they draw.
