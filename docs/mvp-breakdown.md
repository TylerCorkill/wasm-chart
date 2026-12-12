# MVP 0.1 ticket breakdown

The MVP (milestones M0–M5 of `docs/architecture-plan.html`) split into PR-sized tickets. Proposed by the plan's author (the Architecture session) on 2026-12-11 and adopted with the owner decisions in `docs/decisions.md`.

Linear project: [MVP 0.1](https://linear.app/theboiler/project/mvp-01-3818c3aa47dd). Each ticket's full text is in `docs/tickets/<ID>-*.md`; this file is only the map. If the two disagree, the ticket file wins.

Format: **ID Title** — scope. *Done when:* … *Depends on:* …

## M0 Scaffold

- **WART-1 Benchmark TypeScript vs Rust/wasm for heavy chart work** — 1M-value histogram binning and 1M-point line geometry (to Float32Array) in both TS and Rust/wasm, including the Float64Array copy into wasm memory; gzipped size of each. A measurement for the record (D1), not a gate. *Done when:* `docs/spikes/ts-vs-wasm.md` has timings on Chrome, Firefox, Safari (median of 20 runs) and sizes. *Depends on:* WART-4.
- **WART-2 Create Cargo workspace with core, render and wasm crates** — `wasmchart-core`, `wasmchart-render` (features `canvas`, `wgpu`, `svg`), `wasmchart-wasm`; clippy + rustfmt. *Done when:* `cargo test` passes; a check proves `wasmchart-core` has no web-sys/wasm-bindgen dependency. *Depends on:* none.
- **WART-3 Create pnpm workspace for api, canvas, gpu and conformance packages** — `packages/api` private; canvas and gpu publishable ESM + .d.ts; `sideEffects` false except element/auto entries. *Done when:* one build command emits `dist/` for canvas and gpu with types. *Depends on:* WART-2.
- **WART-4 Build canvas.wasm and gpu.wasm from one crate** — build `wasmchart-wasm` with feature `canvas` and with `gpu` via wasm-bindgen + wasm-opt, copied into each package's dist. *Done when:* both files emitted and gzipped sizes printed. *Depends on:* WART-2, WART-3.
- **WART-5 Write the shared lazy wasm loader** — lazy shared instance per page; default URL via `new URL(..., import.meta.url)`; `init({ wasm: URL|Response|ArrayBuffer })`; streaming instantiate with fallback when not served as `application/wasm`; import touches no `window`/`document`. *Done when:* unit tests per input type; Node import of both packed packages succeeds. *Depends on:* WART-3, WART-4.
- **WART-6 Spike: Binaryen trimming of wasm-bindgen output** — two dummy chart exports; remove one with `wasm-metadce` rooted on the other; glue still loads and the kept export works. *Done when:* a CI script reproduces it; `docs/spikes/trimming.md` notes glue constraints. *Depends on:* WART-4, WART-10.
- **WART-7 Spike: wgpu with WebGPU and WebGL2 chosen at runtime** — clear a canvas through wgpu on WebGPU, and on WebGL2 when WebGPU is forced off; two canvases sharing one device. *Done when:* playground page works both ways in Chrome; gzipped `gpu.wasm` recorded; owner sets the GPU size limit (D11). *Depends on:* WART-4.
- **WART-8 Clear a canvas through Canvas2D from createChart** — minimal `createChart(el, {})` in the canvas package clears to the theme background. *Done when:* playground shows it. *Depends on:* WART-5, WART-10.
- **WART-9 Set up the Vite playground with a package switch** — toggle canvas/gpu (and force-WebGL2), spec textarea that re-renders. *Done when:* switching packages re-renders without reload; also wires gpu createChart to the wgpu clear (A4). *Depends on:* WART-7, WART-8, WART-10.
- **WART-10 Set up CI** — Rust tests, lint, both wasm builds, TS build, size report artifact, headless Chrome smoke check with a software GPU adapter and a WebGL2-only lane. *Done when:* green on a PR with a size report attached. *Depends on:* WART-2–5.

## M1 Shared pipeline

- **WART-11 Add DataSet and column types with native ingest (Rust)** — f64/time/string columns, validation, native ingest (A3). *Done when:* unit tests incl. NaN/null and mismatched lengths → error with path. *Depends on:* WART-2, WART-3.
- **WART-56 Convert row objects and typed arrays to columns in the TS API** — row objects → columns, typed-array pass-through, Float64Array copied once, mismatched-length error with path (A3). *Done when:* TS unit tests. *Depends on:* WART-3, WART-4, WART-5, WART-8, WART-10, WART-11.
- **WART-12 Add spec validation with path errors and generated TS types** — serde + path errors (`ChartSpecError` "series[1].data.ms: length 99, expected 100"); tsify emits types into `packages/api`. *Done when:* TS build fails if generated types drift; error-path tests. *Depends on:* WART-3, WART-4, WART-10, WART-11, WART-16, WART-56.
- **WART-13 Add linear and log scales with nice ticks and number formatting** — *Done when:* table-driven tests against reference ticks for ≥20 domains. *Depends on:* WART-2, WART-3, WART-16.
- **WART-14 Add time scale with calendar ticks and date formatting** — local by default, `utc: true` option (D6). *Done when:* tests from milliseconds to decades. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-13, WART-56.
- **WART-15 Add band scale** — *Done when:* unit tests (padding, rounding). *Depends on:* WART-3, WART-10, WART-13.
- **WART-16 Add Scene, Mark types and hit-test index** — Rect/Path/Line/Text marks; spatial index for nearest/inside queries. *Done when:* nearest-point and inside-rect on 100k marks under 1 ms per query (native). *Depends on:* WART-2, WART-3.
- **WART-17 Add TextMeasure with browser and native implementations** — browser: `measureText` on a hidden 2D context via JS; native: fixed metrics table; wait for `document.fonts` before first layout and re-layout when fonts change. *Done when:* deterministic native tests; browser widths within 1px of DOM span widths. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-16, WART-56.
- **WART-18 Compute layout: plot rect, axis, title and legend boxes** — *Done when:* snapshot tests of computed rects for 6 size/label combos. *Depends on:* WART-13, WART-16, WART-17.
- **WART-19 Generate axes, gridlines and title as marks** — *Done when:* SVG snapshot of an empty chart with axes. *Depends on:* WART-13, WART-16, WART-17, WART-18, WART-21, WART-27.
- **WART-20 Add theme tokens with light and dark presets** — *Done when:* both presets render in snapshots. *Depends on:* WART-8, WART-9, WART-16, WART-18, WART-19, WART-21.
- **WART-21 Add SVG renderer and insta snapshot harness** — *Done when:* snapshot tests run in `cargo test`. *Depends on:* WART-3, WART-10, WART-16, WART-22.
- **WART-22 Add Canvas2D renderer** — shapes only, DPR aware. *Done when:* empty chart renders in the playground, crisp at DPR 1/2/3. *Depends on:* WART-4, WART-8, WART-9, WART-10, WART-16, WART-56.
- **WART-23 Add the shared DOM label layer** — Text marks as positioned spans over the canvas; reused by both packages. *Done when:* labels align with SVG snapshot positions within 1px. *Depends on:* WART-3, WART-9, WART-10, WART-16, WART-17, WART-19, WART-21, WART-22, WART-56.
- **WART-24 GPU renderer: batching, instance buffers, rect and segment shaders, MSAA** — *Done when:* empty chart on WebGPU and WebGL2. *Depends on:* WART-4, WART-7, WART-9, WART-10, WART-16, WART-22, WART-56.
- **WART-25 GPU renderer: thick lines with joins and dashes, pixel-snapped axes** — *Done when:* conformance cases for joins/dashes pass within tolerance. *Depends on:* WART-16, WART-21, WART-22, WART-24, WART-27, WART-56.
- **WART-26 Share one GPU device per page and one WebGL2 context across charts** — shared WebGPU device; shared offscreen WebGL2 context with `transferToImageBitmap`. *Done when:* a page with 30 charts renders on WebGPU and forced WebGL2 with no lost contexts. *Depends on:* WART-7, WART-9, WART-10, WART-16, WART-24, WART-56.
- **WART-27 Build the conformance suite harness** — Playwright runs the same specs on Canvas2D, WebGPU, forced WebGL2; compares with the SVG snapshot within pixel tolerance. *Done when:* empty-chart case passes all three in CI. *Depends on:* WART-3, WART-10, WART-16, WART-21, WART-22, WART-24, WART-56.

## M2 Line chart

- **WART-28 Add chart registry, register() and the per-chart wasm export pattern** — `defineChart`, `register(...charts)`, unregistered-type `ChartSpecError`; Rust `Handle::build::<K>()` generic; trait object kept after build; decides the `createChart` spec typing when only some charts are registered. *Done when:* register/unregistered tests; a dummy chart builds through it. *Depends on:* WART-4, WART-5, WART-6, WART-8, WART-9, WART-10, WART-11, WART-12, WART-13, WART-14, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-27, WART-56.
- **WART-29 Implement line transform: multi-series, sort check and gaps** — *Done when:* native tests incl. NaN/null gaps and unsorted input. *Depends on:* WART-11, WART-12, WART-13, WART-14, WART-28.
- **WART-30 Implement line marks with linear, step and monotone curves and the line chart export** — `line_build` export, JS `line`. *Done when:* SVG snapshots per curve; conformance passes on all three backends. *Depends on:* WART-9, WART-10, WART-11, WART-12, WART-13, WART-14, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-25, WART-27, WART-28, WART-29, WART-56.
- **WART-31 Add legend, series colours and point markers** — *Done when:* snapshots for 1, 3, 10 series. *Depends on:* WART-12, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-23, WART-24, WART-27, WART-28, WART-29, WART-30.
- **WART-32 Meet line chart performance budgets** — *Done when:* CI perf page: 10k-point first draw <16 ms in both packages; 1M-point redraw <16 ms on WebGPU and WebGL2 (record actuals). *Depends on:* WART-9, WART-10, WART-24, WART-25, WART-26, WART-27, WART-28, WART-30, WART-31, WART-56.

## M3 Histogram

- **WART-33 Implement the histogram binning transform** — count, width, thresholds, Sturges, Scott, Freedman–Diaconis; half-open bins, last closed; non-finite dropped with a warning. *Done when:* bin counts match numpy.histogram fixtures for 10 datasets. *Depends on:* WART-11, WART-12, WART-16, WART-28.
- **WART-34 Implement the histogram chart with count, density and percent** — `histogram_build`, JS `histogram`. *Done when:* snapshots + conformance on all backends. *Depends on:* WART-9, WART-12, WART-13, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-27, WART-28, WART-30, WART-33.
- **WART-35 Meet the binning performance budget** — *Done when:* bin 1M values <50 ms in Chrome (record Firefox/Safari). *Depends on:* WART-10, WART-12, WART-16, WART-32, WART-33, WART-56.

## M4 SDK lifecycle, interaction, element and trimming

- **WART-36 Add update (partial merge), setData fast path and destroy** — *Done when:* tests that setData skips parsing; memory stable over 1,000 create/destroy. *Depends on:* WART-5, WART-10, WART-12, WART-21, WART-27, WART-28, WART-30, WART-34, WART-56.
- **WART-37 Add auto-resize and device-pixel-ratio change handling** — *Done when:* resize re-enters layout only (asserted); no blur after DPR change. *Depends on:* WART-10, WART-18, WART-22, WART-23, WART-24, WART-26, WART-27, WART-28, WART-36, WART-38, WART-56.
- **WART-38 Add hover, leave and click events and the default tooltip** — nearest-x for line, bin for histogram; DOM tooltip styleable with CSS. *Done when:* Playwright hover tests on both packages. *Depends on:* WART-10, WART-12, WART-13, WART-14, WART-16, WART-20, WART-23, WART-27, WART-28, WART-29, WART-30, WART-31, WART-34, WART-36, WART-56.
- **WART-39 Add toSVG, backend, isSupported and init options with an API parity test** — gpu options accepted and ignored with a dev warning in the canvas package. *Done when:* parity test asserts identical export lists and signatures. *Depends on:* WART-5, WART-9, WART-10, WART-21, WART-26, WART-27, WART-28, WART-30, WART-34, WART-36, WART-56.
- **WART-40 Recover from GPU device loss and WebGL context loss** — *Done when:* forced device loss / `webglcontextlost` redraws from the last scene. *Depends on:* WART-10, WART-24, WART-26, WART-27, WART-28, WART-36, WART-39, WART-56.
- **WART-41 Add accessibility labels** — canvas `role="img"` and `aria-label` from the title. *Done when:* axe check passes. *Depends on:* WART-10, WART-12, WART-20, WART-23, WART-27, WART-28, WART-30, WART-34, WART-36, WART-38, WART-56.
- **WART-42 Build the `<wasm-chart>` custom element, defineElement and the auto entry** — spec/data properties, CustomEvents, removal → destroy, double-definition warning; `auto.js` registers all charts + element. *Done when:* element tests in Chrome/Firefox/WebKit. *Depends on:* WART-3, WART-5, WART-9, WART-10, WART-27, WART-28, WART-30, WART-34, WART-36, WART-37, WART-38, WART-39, WART-56.
- **WART-43 Build the shared wasm trim step (private package)** — given a wasm file and surviving export names, run Binaryen metadce, write content-hashed output. *Done when:* line-only trim is smaller than full by the histogram's twiggy share. *Depends on:* WART-3, WART-4, WART-5, WART-6, WART-10, WART-27, WART-28, WART-30, WART-34.
- **WART-44 Build the Vite trimming plugin** — *Done when:* a line-only Vite app ships trimmed wasm (CI asserts no `histogram_build`). *Depends on:* WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43.
- **WART-45 Build the webpack trimming plugin** — *Done when:* same assertion for webpack 5. *Depends on:* WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43.
- **WART-46 Build the esbuild trimming plugin and verify it with Angular** — reads the metafile on build end; Angular via `@angular-builders/custom-esbuild`. *Done when:* assertion passes for esbuild and an Angular app. *Depends on:* WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43.
- **WART-55 Spike: rewriting wasm references in a Next.js Turbopack build** — find how Turbopack emits and references the wasm (client vs server chunks, manifests, hashed names) and prove a rename + reference rewrite serves correctly. *Done when:* `docs/spikes/turbopack-trim.md` plus a reproducible script. *Depends on:* WART-4, WART-5, WART-8, WART-28, WART-30.
- **WART-47 Build `wasmchart trim` for Next.js Turbopack builds** — post-build: find wasm in `.next`, trim, rename hashed file, update all references. *Done when:* `next build` (Turbopack) + postbuild serves trimmed wasm with no stale-cache path. *Depends on:* WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-43, WART-55.

## M5 Harden and publish 0.1

- **WART-48 Smoke apps: vanilla Vite, webpack, esbuild and plain HTML via CDN** — *Done when:* each builds against both packed packages, charts draw (Playwright), trimmed where applicable. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-28, WART-30, WART-34, WART-39, WART-42, WART-43, WART-44, WART-45, WART-46.
- **WART-49 Smoke apps: React 19, React 18, Vue, Svelte and Angular** — React 18 documents a ref snippet. *Done when:* same. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-28, WART-30, WART-34, WART-38, WART-39, WART-41, WART-42, WART-43, WART-44, WART-46, WART-48.
- **WART-50 Smoke apps: Next.js (webpack and Turbopack), Nuxt and SvelteKit** — *Done when:* same, plus SSR import check. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-28, WART-30, WART-34, WART-39, WART-42, WART-43, WART-44, WART-45, WART-47, WART-48, WART-49, WART-55.
- **WART-51 Run tests across Chrome, Firefox and WebKit, plus a no-WebGPU run** — *Done when:* green in CI. *Depends on:* WART-9, WART-10, WART-27, WART-36, WART-37, WART-38, WART-39, WART-40, WART-41, WART-42, WART-56.
- **WART-52 Enforce size and speed budgets in CI** — *Done when:* a PR fails when a size budget is exceeded or speed regresses past 2× the CI baseline (D17). May not start until D11 is set. *Depends on:* WART-4, WART-6, WART-7, WART-10, WART-32, WART-35, WART-43.
- **WART-53 Build the docs site with live examples** — leads with `@wasmchart/canvas` (D8). *Done when:* every public API documented with a running example. *Depends on:* WART-3, WART-4, WART-5, WART-10, WART-12, WART-24, WART-26, WART-28, WART-30, WART-31, WART-34, WART-36, WART-37, WART-38, WART-39, WART-40, WART-41, WART-42, WART-44, WART-45, WART-46, WART-47, WART-48, WART-49, WART-50.
- **WART-54 Set up the release pipeline with a dry-run publish** — changesets fixed group, license files (D4), publish workflow running `--dry-run` only, npm name check reported (D3, D18). *Done when:* the dry-run publish passes in CI. No real publish (D18). *Depends on:* WART-2, WART-3, WART-4, WART-10, WART-42, WART-44, WART-45, WART-46, WART-47, WART-48, WART-49, WART-50, WART-51, WART-52, WART-53.

## Known risks (from the plan's author)

- WART-6: if wasm-bindgen glue can't tolerate removed exports, trimming needs custom glue generation (large change to M4).
- WART-7: wgpu size (naga on the WebGL2 path), runtime backend selection, one device for many canvases.
- WART-26: per-frame copy cost of `transferToImageBitmap` with many charts is unmeasured.
- WART-55/47: Turbopack output layout (manifests, server vs client chunks, hashed references).
- Headless CI WebGPU on software adapters can be flaky; WART-10/27 pin flags and keep a WebGL2-only lane.
- Fonts loading after first layout cause layout shift; WART-17 needs a re-layout path.
- Data copy on every `setData` (8 MB per 1M f64) matters for streaming; WART-1 measures it.
