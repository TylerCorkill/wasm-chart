# @wasmchart/vite-plugin

Removes the charts your app does not use from the wasm that `@wasmchart/canvas` or `@wasmchart/gpu` ships. An app that registers only `line` ends up with a wasm file without the histogram code. Works in Vite, and so in Nuxt, SvelteKit and Astro.

```ts
// vite.config.ts
import wasmchart from '@wasmchart/vite-plugin';

export default { plugins: [wasmchart()] };
```

Supported Vite versions: 7.3.8 (Rollup) and 8.4.2 (Rolldown), the latest major and the one before; the peer range is `^7.0.0 || ^8.0.0`. Node 24 or later.

## What it does

In a production build, for the client output only, it looks at the JS chunks of the build for the chart markers (`wasmchart:chart:line`, `wasmchart:chart:histogram`, ...) that the charts you import carry. Every chart without a marker is removed from the wasm, together with the code only it uses. The trimmed wasm gets a new name (`canvas-<hash>.wasm`, `gpu-<hash>.wasm`) in the same directory, the old file is dropped from the output and every reference to it in the JS, HTML, CSS and JSON files of the build (including `.vite/manifest.json`) is rewritten.

- Nothing to remove (every chart is used, as with `@wasmchart/canvas/auto`, or no chart was detected): the wasm is left as it is, same name and bytes.
- If trimming fails for any reason the build still passes: you get the warning `[wasmchart] trimming skipped: <message>` and the wasm is shipped untrimmed.
- The plugin does nothing when the build has no `canvas.wasm` or `gpu.wasm`. It matches on the file name, whatever the folder.

## Options

```ts
wasmchart({ enabled?: boolean, verbose?: boolean })
```

| Option | Default | |
|---|---|---|
| `enabled` | `true` | `false` turns the plugin off; Binaryen is never loaded. |
| `verbose` | `false` | One line per wasm file, e.g. `[wasmchart] canvas.wasm: kept line; removed histogram; gzip 120 KB -> 80 KB`. |

On Vite 8 (Rolldown), trimming the `gpu` wasm takes a while (Binaryen runs over a large module) and Rolldown may add a `PLUGIN_TIMINGS` notice to the build output because of it.

## Not trimmed

- Wasm inlined into the JS (`build.assetsInlineLimit` larger than the wasm; the packages' wasm is far above the default).
- `build.lib` mode and `experimental.renderBuiltUrl`.
- Dev server (`vite dev`) and SSR output.
- Rollup without Vite.

## Caveats

- Chunk hashes are not recomputed after the rename: a chunk file name does not change although its content does. A browser that cached an old chunk keeps asking for the old wasm name, which is no longer served, until that chunk's name changes for another reason.
- Subresource Integrity (`integrity` attributes) is not updated.
- Source maps are not updated: they may reference the old wasm name and be offset by the length difference.
- A user asset whose file name is `canvas.wasm` or `gpu.wasm` would be treated as ours.
