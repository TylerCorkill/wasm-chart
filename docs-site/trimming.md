# Trimming the wasm

`@wasmchart/canvas` ships one wasm file with every chart type. A build plugin removes the chart types your app does not register, together with the code only they use: an app that registers only `line` ships a wasm without the histogram code. Trimming is optional; without it the full wasm is served and everything works.

The plugins find the charts you use by the marker string each chart module carries (`wasmchart:chart:line`), so register only the charts you need, and import `line` and `histogram` by name rather than through the `auto` entry (which registers every chart and leaves nothing to remove). They work the same for `@wasmchart/gpu`. The code below is from the smoke apps CI builds with each plugin, trimmed, and checks.

If trimming fails for any reason the build still passes with a `[wasmchart] trimming skipped: <message>` line and the wasm is shipped untrimmed. These build-time messages are not [runtime warnings](/warnings): they have no `Wnnn` code and appear only in your build output.

## Vite

`@wasmchart/vite-plugin` supports Vite 7 and 8 (and so Nuxt and SvelteKit).

<<< @/../examples/smoke/vite-vanilla/vite.config.ts#import

<<< @/../examples/smoke/vite-vanilla/vite.config.ts#plugin

## webpack

`@wasmchart/webpack-plugin` supports webpack 5, and Next.js built with webpack.

<<< @/../examples/smoke/webpack-vanilla/webpack.config.mjs#import{js}

<<< @/../examples/smoke/webpack-vanilla/webpack.config.mjs#plugin{js}

## esbuild

`@wasmchart/esbuild-plugin` also copies the wasm to the output directory under a content-hashed name, which esbuild does not do by itself. The output must be `format: 'esm'`.

<<< @/../examples/smoke/esbuild-vanilla/build.mjs#import{js}

<<< @/../examples/smoke/esbuild-vanilla/build.mjs#plugin{js}

## Angular

The Angular CLI uses the esbuild plugin through `@angular-builders/custom-esbuild`: the builder lists a plugin file, and that file exports the plugin.

<<< @/../examples/smoke/angular/angular.json

<<< @/../examples/smoke/angular/wasmchart.plugin.mjs#import{js}

<<< @/../examples/smoke/angular/wasmchart.plugin.mjs#plugin{js}

## Next.js with Turbopack

Turbopack has no plugin hook for rewriting output files, so `@wasmchart/cli` trims after the build: `wasmchart trim .next` finds the wasm, trims it, renames it and rewrites every reference. Run it after every `next build`, on a fresh build output.

<!--@include: ../packages/cli/README.md#setup-->

Next.js with webpack uses the webpack plugin above.
