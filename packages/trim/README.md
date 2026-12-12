# @wasmchart/trim

Private package (never published). The one place that removes unused charts from a `canvas.wasm` or `gpu.wasm`. The Vite, webpack and esbuild plugins and the `wasmchart trim` CLI (WART-44 to 47) depend on it with `workspace:*` as a devDependency and bundle it with tsup (`noExternal`). `binaryen` is a runtime `dependency` of each consumer, at the same exact version as here, so a bundled copy finds the consumer's own Binaryen.

Build it with `pnpm --filter @wasmchart/trim build`; `pnpm --filter @wasmchart/trim test` builds first (`pretest`) and needs `pnpm build` to have run (it reads `packages/{canvas,gpu}/dist/*.wasm`) and `twiggy` for the size test.

## The marker contract (X4)

A chart is "used" when its marker string is in the app's bundle. The marker is the literal text `wasmchart:chart:<type>`, where `<type>` is the chart's `type` and the prefix of its wasm export `<type>_build`.

- `defineChart` puts the marker on the frozen chart object it returns.
- **Every chart module passes the marker as a string literal** (`defineChart('line', build, { a11yName, marker: 'wasmchart:chart:line' })`); `defineChart` throws when it is not `wasmchart:chart:<type>`. A template built at run time (`` `wasmchart:chart:${type}` ``) is not found: minifiers do not fold it, so the text never reaches the bundle (WART-55, `docs/spikes/turbopack-trim.md`, question 6).
- The module is side-effect free and the call carries `/*#__PURE__*/`, so a chart nobody imports is tree-shaken together with its marker.
- A test (`tests/find-used-charts.test.ts`) bundles the real chart modules with `esbuild --minify` and checks the marker is there for a used chart and absent for one that is imported but unused.

## API

```ts
trimWasm({ wasm, keepCharts, optimize? }): Promise<{ wasm, removed, hash, reason? }>
findUsedCharts(sources: string[]): string[]
listExports(wasm: Uint8Array): string[]
hashedFileName(base: string, wasm: Uint8Array): string
class TrimError extends Error { name: 'TrimError'; cause?: unknown }
```

- `trimWasm` removes the `<chart>_build` exports (the exports matching `/^([a-z0-9_]+)_build$/`) of every chart not in `keepCharts`, and the code only they reach. All other exports are kept, so the unmodified wasm-bindgen glue still works (WART-6, `docs/spikes/trimming.md`). Route: `wasm-metadce` with every export except the removed ones as a root and every import as a root, then `wasm-opt -Os` with the flags of `scripts/build-wasm.mjs`. The output is checked with `WebAssembly.validate`.
  - Names in `keepCharts` without a `_build` export are ignored. Nothing left to keep: the input comes back unchanged (same `Uint8Array`), `removed: []`, `reason: 'no-charts-detected'`. Every chart kept: the same, with `reason: 'nothing-to-remove'`.
  - `optimize: false` skips the `wasm-opt` pass (used by the size measurement only).
  - Deterministic, and safe to call in parallel: each call has its own temp directory (`wasmchart-trim-*`, always removed).
  - `hash` is the first 8 hex characters of the SHA-256 of the output (the input when unchanged).
- `findUsedCharts(sources)` takes file contents and returns the sorted unique names of the markers in them. Marker text elsewhere is a false positive; it only keeps extra code.
- `hashedFileName('canvas', wasm)` is `canvas-<hash>.wasm`.
- `TrimError` wraps every failure with the original error as `cause`. Check it by `err?.name === 'TrimError'`, not `instanceof`, since each consumer bundles its own copy.

`bin/assert-exports.mjs <file.wasm> [--present a,b] [--absent c,d]` prints the exports (no flags) or `ok`; it exits 1 with a message on stderr for a mismatch, an unreadable or non-wasm file or an unknown flag.

## Size measurement

Shared with WART-52 (the `budgets` check). `scripts/build-unstripped.mjs` runs the pinned wasm-bindgen CLI on `target/wasm-build/canvas.wasm` (left by `pnpm build:wasm`) with no wasm-opt, which gives `target/wasm-build/unstripped/canvas_bg.wasm` with its names kept. `scripts/measure-trim.mjs` measures that one file:

| | |
|---|---|
| `fullRaw` | byte length of the file |
| `trimmedLine` | byte length of `trimWasm({ keepCharts: ['line'], optimize: false })` |
| `histogramRetained` | `retained_size` of the item named exactly `export "histogram_build"` in `twiggy dominators <file> -f json` |

Pass rule: `trimmedLine <= fullRaw - 0.9 * histogramRetained`, all raw bytes. No exact twiggy match is an error that lists the 5 closest names. Run directly (`node packages/trim/scripts/measure-trim.mjs`) it merges `canvas-wasm-trimmed-line`, `canvas-wasm-trimmed-line:full-raw` and `canvas-wasm-trimmed-line:histogram-retained` into `.budgets/measurements.json` (the size test does the same).

`trimWasm` passes `-g` to metadce so that a module with a names section keeps it. Without it metadce drops the names section (about 40% of the unstripped file), `trimmedLine` shrinks by that much too, and the pass rule holds for the wrong reason. Release files have no names section, so `-g` changes nothing for them.

twiggy is pinned to 0.8.0 (`cargo install twiggy --version 0.8.0 --locked`); CI installs it in the `build` job.
