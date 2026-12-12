# Project decisions

Decisions the project owner has made that apply across tickets. Tickets cite this file instead of repeating them; a ticket's own *Decisions* section covers anything specific to it. When a decision here changes, every ticket that depends on it is re-groomed.

The architecture plan is `docs/architecture-plan.html` (draft 6). Where this file and the plan disagree, this file wins.

## Settled (owner, 2026-12-11)

| # | Topic | Decision |
|---|-------|----------|
| D1 | Engine language | **Rust compiled to wasm**, as in the plan. The TS-vs-wasm benchmark ticket is a measurement for the record, not a gate. |
| D2 | Audience and packaging | Web front ends only. Two npm packages with one identical API: `@wasmchart/canvas` (Canvas2D) and `@wasmchart/gpu` (WebGPU, WebGL2 fallback via wgpu). Rust crates stay private; no public Rust API. |
| D3 | Names | Use the placeholders `@wasmchart/canvas`, `@wasmchart/gpu`, `@wasmchart/vite-plugin`, `@wasmchart/webpack-plugin`, `@wasmchart/esbuild-plugin`, `@wasmchart/cli` (bin `wasmchart`) and the tag `<wasm-chart>` everywhere. The publish ticket checks npm availability; a rename, if any, happens there. |
| D4 | License | `MIT OR Apache-2.0` (dual), with `LICENSE-MIT` and `LICENSE-APACHE` at the repo root and in every published package. |
| D5 | Browser baseline | Last two stable versions of Chrome, Edge, Firefox and Safari, including iOS Safari. Required: WebAssembly, WebGL2, custom elements, ResizeObserver, OffscreenCanvas. WebGPU is used where present, never required. |
| D6 | Time zone | Time scales use **local time** by default; `x: { scale: 'time', utc: true }` switches ticks and labels to UTC. Tests run with `TZ=UTC` set, plus explicit local-zone cases where needed. |
| D7 | Tooling | **pnpm** workspaces (pinned via `packageManager` in the root `package.json`) and **changesets**, with one fixed version group for canvas, gpu, the three plugins and the CLI. |
| D8 | Docs lead | Docs and examples lead with `@wasmchart/canvas`; `@wasmchart/gpu` is recommended for large data. |
| D9 | Wasm instance lifetime | One wasm instance per page for the page's lifetime. No reset when the last chart is destroyed in the MVP; docs state that wasm memory keeps its peak size. |
| D10 | Server-side SVG | Not in the MVP. The MVP only promises that importing either package on the server is safe (touches no `window`/`document`). |
| D11 | GPU package size limit | **Not set yet.** The wgpu spike measures gzipped `gpu.wasm`; the owner then sets the limit and decides whether wgpu stays. GPU renderer tickets depend on that spike and are written assuming wgpu stays; if the owner drops wgpu they are re-groomed before work starts. |
| D12 | Unforeseen problems | When an implementer hits something a ready ticket did not foresee, they choose the **simplest option that meets the acceptance criteria** and explain it in the PR description. They stop only if an acceptance criterion cannot be met at all; then they leave the ticket blocked with a written note and move on. |
| D13 | Declined for now | Single-chart subpath builds, a general-purpose standalone trim command (only `wasmchart trim` for Turbopack exists), and a low-level `renderToCanvas`/`computeScene` API. |
| D15 | Repository | `git@github.com:TylerCorkill/Wasm-chart.git` (GitHub, private, empty on 2026-12-11). WART-2 makes the first commit on `main` and pushes it. All CI is GitHub Actions in this repo. |
| D16 | Merging | The implementer opens a PR from a branch named by Linear (`gitBranchName`), and squash-merges it once all required checks are green. The owner reviews after merge if they want to. No PR waits for the owner. |
| D17 | Speed budgets | Size budgets fail PRs in CI. Speed budgets (16 ms draws, 50 ms binning) are measured on the owner's Mac (Apple Silicon, latest stable Chrome, Firefox and Safari) by a committed script, before the milestone that owns them closes, and the numbers are committed under `docs/perf/`. On CI's software GPU, speed is checked only as a regression guard: a run slower than 2× the committed CI baseline fails. Benchmark spikes (WART-1) use the same machine. Until a perf ticket's numbers are recorded, the implementer runs the script on whatever Mac they have and notes the machine in the PR; the owner re-runs it before closing the milestone. |
| D18 | Publishing | **Held.** No npm publish in this project, and no `NPM_TOKEN` exists. WART-54 builds the release pipeline (changesets, fixed version group, license files, a publish workflow that runs `pnpm publish --dry-run` only) and checks npm name availability, reporting the result. A real publish is a later decision. |
| D19 | Docs site | VitePress, deployed to GitHub Pages at `https://tylercorkill.github.io/Wasm-chart/` by a GitHub Actions workflow. If Pages can't be turned on for the repo (a private repo needs a paid plan), the workflow still builds the site and uploads it as an artifact, the deploy job is left disabled, and the PR says so. |
| D20 | Browser coverage | CI runs Playwright Chromium, Firefox and WebKit (latest bundled versions) on every PR. Real Safari on macOS and iOS, and the previous version of each browser, are covered by a manual pre-release checklist (`docs/release-checklist.md`, written in WART-51). |
| D21 | Tool versions | Bundlers and frameworks: the latest major on npm when the ticket starts, plus the one before it, each pinned in its smoke app or test fixture (Vite, esbuild, Angular, React 19 and 18, Vue 3, Svelte, Nuxt, SvelteKit). webpack 5 only. Next.js: current major only. |
| D22 | Warnings | Library warnings use `console.warn` in all builds (no development detection), deduplicated per chart per distinct message, each prefixed with a stable code (`[wasmchart W001] …`, codes listed in `docs/warnings.md`, which the ticket adding a warning extends). `init({ warnings: false })` silences them. No warning event API in 0.1. |
| D14 | Not in the MVP | Zoom, pan, brushing; animations; GPU compute and worker rendering; React/Vue/Svelte/Angular wrappers; stacked or grouped histograms (see the plan). |

## Architecture decisions (plan author, 2026-12-11)

Answers from the plan's author to questions grooming raised. The plan page is being updated to match.

| # | Topic | Decision |
|---|-------|----------|
| A1 | Point marks | `Mark::Point { at, radius, style, hit }` is added in WART-16 with the other marks, and the hit-test index covers points. Each renderer draws it natively: WART-21 SVG `<circle>`, WART-22 Canvas2D `arc`, WART-24 GPU instanced quad with a signed-distance-field circle in the fragment shader. Circles are never tessellated into Paths. WART-30/31 emit Point marks for markers and isolated points. |
| A2 | Scene fixture | `Scene` is serde-serialisable (WART-16), and WART-16 commits a hand-written fixture `tests/fixtures/empty-axes.scene.json`. WART-22, WART-24 and WART-27 render that fixture and depend on WART-16, not WART-19. WART-19's done-when includes: its generated empty-chart scene matches the fixture in the conformance suite (or the fixture is updated to it in the same PR). |
| A3 | Data ingest split | WART-11 is the Rust half (column types, validation, f64/time/string ingest, native tests; depends on WART-2). WART-56 is the TS half (row objects to columns, typed-array pass-through, mismatched-length error with path; depends on WART-3, WART-5, WART-11). |
| A4 | Backend option | `init({ gpu: { backend: 'auto' \| 'webgpu' \| 'webgl2' } })`, default `'auto'`. The canvas package accepts and ignores `gpu` with a warning (D22). A forced `'webgpu'` where WebGPU is unavailable makes `isSupported()` return `false` and `init` reject with a clear error. WART-9 wires `@wasmchart/gpu`'s `createChart` to the wgpu clear and depends on WART-7. |
| A5 | `<wasm-chart>` spec semantics | Setting `el.spec` **replaces** the whole spec (keys left out return to defaults); `chart.update(partial)` keeps merge semantics. (1) Setting a spec structurally equal to the current one is a no-op, and the element re-enters the pipeline only from the earliest stage a change affects (data unchanged → skip ingest and transform; only layout keys changed → start at layout). (2) Typed arrays inside a spec are compared by identity, never deep-compared or re-copied; docs tell apps to keep the same array instance when data is unchanged and pass a new one for new data, never mutating in place. (3) Data set through `el.data` survives a spec replacement unless the new spec carries its own data for that series. |

## Test infrastructure (author, 2026-12-11)

| # | Topic | Decision |
|---|-------|----------|
| T1 | One browser-test layout | There is **one** root `playwright.config.ts`, created by WART-10, and every browser spec in the repo runs through it (`testMatch` covers `tests/browser/**`, `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts`). It has exactly four projects: `chromium-webgpu` (WART-10's WebGPU flags), `chromium-webgl2` (WebGPU really unavailable: `--disable-features=WebGPU`, no init-script deletes), `firefox`, `webkit`. No other ticket adds projects; tickets that need another server add an entry to the config's `webServer` array. Specs parametrise over **package** (`canvas`, `gpu`) inside each project. The gpu package uses `backend: 'auto'`, so its backend follows the project, and a spec reads `chart.backend` (or the internal `data-wasmchart-backend` attribute before WART-39) and records it as a Playwright annotation. The conformance suite (WART-27) is specs under `packages/conformance/tests/` and has no config of its own; its "forced WebGL2" lane is the `chromium-webgl2` project. CI (WART-10) runs one `browser` job per project as a matrix (`browser (chromium-webgpu)`, …), all required checks, except that `chromium-webgpu` is non-gating while the runner has no WebGPU adapter. WART-51 adds Firefox/WebKit-specific fixes, the per-project tolerance multiplier (project `metadata.toleranceMultiplier`, ≤ 2, applied to `maxDiffRatio` only), the wasm-bindgen-test job and the release checklist. It adds no projects. A spec skipped in one project carries a `test.skip` with a linked WART Linear issue. |
| T2 | `depends-on` completeness | A ticket's `depends-on` lists every ticket whose deliverable it uses (API, file, script, chart, test harness), not only the nearest one. Grooming fixes gaps where it finds them, in the ticket and in `docs/mvp-breakdown.md`, and the Linear blocking relations follow at sync. |

## Cross-ticket contracts (author, 2026-12-11, from grooming round 1)

| # | Topic | Decision |
|---|-------|----------|
| X1 | Warnings | One helper, `packages/api/src/warn.ts`, owned by WART-28: `warn(chart, { code, path, message })` (dedup per chart through a module `WeakMap<object, Set<string>>` keyed by the printed line) and `setWarningsEnabled(on)`. WART-39 adds `warnPage(code, message)` (dedup per page) to the same file. Printed form: `[wasmchart Wnnn] path: message`, or `[wasmchart Wnnn] message` with no path. `docs/warnings.md` has one table, `| Code | Message | When | Added by |`, created by whichever ticket merges first. **Codes are reserved per ticket, not taken at merge time:** W000 test-only (WART-28), WART-29 W010–W019, WART-33 W020–W029, WART-34 W030–W039, WART-39 W040–W049, WART-40 W050–W059, WART-42 W060–W069, WART-31 W070–W079, WART-36 W080–W089, WART-37 W090–W099, WART-38 W100–W109, WART-41 W110–W119; a ticket not listed asks during grooming. Each ticket uses the lowest codes of its range. Rust-emitted warnings get a `pub const <MEANING>: &str = "Wnnn"` in `crates/wasmchart-core/src/warnings.rs`; JS-only warnings don't. Build-time plugin and CLI messages (`[wasmchart] trimming skipped: …`) are not D22 warnings: no code, not in `docs/warnings.md`. |
| X2 | Spec types | WART-12 owns every spec type, its name and its field-level validation (`CommonSpec`, `AxisSpec`, `SeriesSpec`, `DataSlot`, `CurveKind`, `ScaleKind`, `BinsSpec`, `BinMethod`, `HistogramSpec`, `LineSpec`) and the exact error strings. Later tickets never redefine or rename them. They add only cross-field or semantic rules, in a `Validate` impl in their own module, with paths and messages written in their ticket. Charts receive data as `&[DataSet]`, and series *i* finds its columns through its `DataSlot` index; the `ChartKind` trait (WART-28) uses `&[DataSet]`. |
| X3 | Build boundary | WART-28 defines the sequence: `createChart` checks the element (WART-8 TypeError), then the registry (sync `ChartSpecError`, no canvas created), then after wasm loads runs `extractData` → `ingest` per data object (WART-56) → `handle.set_datasets(handles)` → `getBuild(wasm)(handle, spec)`. Rust spec errors cross as a JsValue `{ path, message }` and become `ChartSpecError(path, detail)`. Errors that happen after the synchronous return go to `console.error('wasmchart:', err)`. The Handle keeps its DataSets for WART-36. `ChartKind::legend` receives `&Theme`. |
| X4 | Chart marker | `defineChart` (WART-28) puts the literal string `wasmchart:chart:<type>` in the returned frozen object as `marker`. Chart definition modules are side-effect free (`sideEffects: false`, `/*#__PURE__*/` on the `defineChart` call), so a tree-shaken chart leaves no marker. `<type>` equals the `<type>_build` export prefix. WART-43 depends on WART-28. |
| X5 | Perf files | `budgets.json` at the repo root is the only file holding limits and CI baselines (`ciBaselineMs`); there is no `docs/perf/ci-baseline.json`. Measurements go to `.budgets/measurements.json` as a flat `{ "<key>": number }` (ms for speed, bytes for size). Keys: `line-first-draw-10k:<canvas|gpu-webgpu|gpu-webgl2>:dpr<1|2>`, `line-redraw-1m:<…>:dpr<1|2>`, `bin-1m:<default|count-30|sturges|scott|thresholds|width>`, sizes as `<canvas|gpu>-wasm-gzip` and `canvas-wasm-trimmed-line` plus the inputs WART-52 needs. WART-32 owns `examples/perf/`, `scripts/perf.mjs` and the CI `perf` job; WART-35 adds its cases to them. WART-52 owns the `budgets` job, `check.mjs`, `update-baseline.mjs` and adding `budgets` to the required checks. No ticket puts a wall-clock assertion in `cargo test` or Vitest: speed is checked only through this budget system (benches and `docs/perf/` notes are fine). |
| X6 | Curves | Step and monotone are flattened to polylines in the core (`scene::flatten`, extended by WART-30). Renderers draw only polylines and are not changed for curves; there is no `CubicTo`. Monotone uses d3 `curveMonotoneX` maths with 16 segments per interval, in pixel space. |
| X7 | Test hook | `chart[Symbol.for('wasmchart.test')]` (WART-36) exposes `counters()` (works after `destroy`, reads page-global `liveHandles`), `whenRendered()` (resolves immediately if nothing is pending and on destroy; exception: after WART-40 gives up GPU recovery it never resolves) and `svg()`, which calls the Rust `Handle::to_svg` that WART-36 adds. WART-39 makes `toSVG()` public over the same Rust call. Hook methods are not in `.d.ts` or api-extractor reports, and the parity test ignores `__`-prefixed and symbol keys. Browser tests that use the public API (`createChart`, the hook) run on the X15 fixture page, which imports the packages from source with a Vite `resolve.alias` mapping each package's generated glue module to `packages/conformance/wasm/<pkg>.test.js`, then calls `init({ wasm: <url of <pkg>.test.wasm> })`. A release glue is never paired with a test wasm (wasm-bindgen glue must match its wasm). WART-56 owns the alias config. |
| X8 | Theme tokens win | Where a later ticket's sizes disagree with WART-20's tokens (for example legend swatch 16/8 vs 12/4), the tokens win and the later ticket is corrected. |
| X9 | GPU backend after loss | The backend is fixed for the page (WART-26). After a device or context loss the SDK recovers on the same backend; it never switches WebGPU → WebGL2 at runtime. |
| X10 | Hit index | Event `index` and `datum` refer to the user's original input rows (mapped through WART-29's `source_index`), never the sorted order. |
| X11 | Test fixtures | Test data is deterministic: one shared generator (mulberry32, seed 42, Box–Muller for normals) in `tests/fixtures/gen.ts` and `crates/wasmchart-core/tests/common/gen.rs`, with identical output. Default chart: 640×400 CSS px, light theme, FixedMetrics (WART-17), `TZ=UTC`. |
| X12 | Changesets and test paths | Each PR that changes a published package adds one changeset naming every published package it touches, bump `minor` while 0.x. A change to any crate compiled into `canvas.wasm` or `gpu.wasm` (`wasmchart-core`, `wasmchart-render`, `wasmchart-wasm`) counts as changing the packages that ship that wasm, even with no API change. `fixtures`-only code, tests, benches and snapshots don't. Private packages, examples, docs and CI need none. WART-3 creates `.changeset/`. Unit tests live in `packages/*/tests/**/*.test.ts` and `scripts/**/*.test.mjs` (root Vitest include); browser specs follow T1. Packages copy the root `LICENSE-MIT` and `LICENSE-APACHE` (created by WART-2) verbatim. |
| X13 | Non-Chromium lanes before WART-51 | Until WART-51 merges, the `firefox` and `webkit` CI jobs run but are non-gating. WART-51 makes them required. |
| X14 | Default answer | A junior question not settled by this file or the ticket is answered with the junior's own "guess if forced", unless it conflicts with a decision here. The author writes it into the ticket body and records it in Decisions as `(junior default)`. |
| X15 | Test wasm and fixture page | WART-56 owns the test build and the shared fixture page. `pnpm build:wasm:test` runs `scripts/build-wasm-test.mjs`, which calls `buildWasm({ crate: 'wasmchart-wasm', features: ['<pkg>', 'fixtures'], outDir: 'packages/conformance/wasm/<pkg>', outName: '<pkg>.test' })` for `canvas` and `gpu` (separate outDirs, because `buildWasm` recreates its outDir; same wasm-opt as release), then flattens both into `packages/conformance/wasm/`, giving `canvas.test.js` + `canvas.test.wasm` and `gpu.test.js` + `gpu.test.wasm` (git-ignored). The only test feature is `fixtures` (WART-36's hooks use it too; there is no `test-hooks` feature). Every `fixture_*` export is `#[cfg(feature = "fixtures")]`. WART-56 also creates `packages/conformance/page/` (Vite, port 4174, `strictPort`, `server.fs.allow` = repo root) with a root `webServer` entry. Browser specs that need raw exports open that page and import the glue module directly (`/packages/conformance/wasm/<pkg>.test.js`), call its default init with the `.test.wasm` URL, then call `fixture_*` exports on the module. Repo files (`tests/fixtures/*`, `tests/snapshots/*`) are fetched from the same server. The public `init({ wasm })` is not used for raw-export access; public-API tests follow X7. In CI the `build` job runs `pnpm build:wasm:test` and uploads `packages/conformance/wasm/` as artifact `test-wasm`; browser jobs download it. WART-56's `check-no-fixtures` script (npm `wabt`, pinned) fails if a release `dist/*.wasm` exports any `fixture_` name. |
| X16 | Snapshots | WART-21 owns the insta harness in `crates/wasmchart-render` behind feature `testing = ["svg", "dep:insta"]` (insta optional). Snapshot files live at repo-root `tests/snapshots/`, via `CARGO_MANIFEST_DIR/../../tests/snapshots` and `prepend_module_to_snapshot(false)`; the caller passes the full name, so files are `tests/snapshots/<name>.snap` and `<name>.snap.svg` (WART-27 passes `conformance__<name>` itself). All SVG snapshot tests live in `crates/wasmchart-render/tests/` (core can't dev-depend on render); they call `wasmchart_core` builders. WART-21 adds `cargo test -p wasmchart-render --features testing` to the `rust` CI job. Test-only builders used across crates or by examples (`LayoutStyle::test_fixture`, `GuideStyle::test_fixture`, `guide::fixture`) are plain `pub` + `#[doc(hidden)]`, not `cfg(test)`; the linker drops them from wasm. |
| X17 | Scene JSON | Scene JSON keys are camelCase everywhere, including fields inside `Mark` variants (`#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]`), so Text uses `rotateDeg`. `None` serialises as `null`. `serde` (derive) and `serde_json` are runtime dependencies of `wasmchart-core`. |
| X18 | Renderer trait | WART-22 owns `pub trait Renderer { fn render(&mut self, scene: &Scene, size: Size, dpr: f32); }` and `RenderError` (`NoContext`, `WebGpuUnavailable`, `Device(String)`) in `crates/wasmchart-render/src/lib.rs`. Constructors are fallible; the GPU constructor is `async fn new(canvas, pref) -> Result<Self, RenderError>`; `render` is sync and infallible. WART-24 and WART-21 depend on that (WART-21 doesn't implement the trait: `render_svg` is a function). WART-8's `canvas2d::clear` and `Handle` path stay until WART-28 wires `createChart` to the renderers. The GPU backend preference set by `init({ gpu: { backend } })` reaches Rust through a wasm export `set_gpu_backend_pref(pref: &str)` added by WART-9; renderers read it. |
| X19 | Required checks list | WART-10's `scripts/protect-main.sh` starts with `rust`, `build`, `browser (chromium-webgl2)`. Later tickets append their own job names (WART-46 `esbuild-angular`, WART-47 `cli-turbopack`, WART-52 `budgets`, WART-53 `docs / build`) in their own PR: push, wait for the new check to report on the PR, run `protect-main.sh`, then merge. Root Playwright `webServer` entries for one package's fixtures may start on every run; slow but accepted for the MVP. |

## Product defaults (owner, approved 2026-12-11)

Product defaults the plan left open, approved one by one by the owner. They follow d3/Vega conventions unless a reason is given.

**Numbers, dates and text**
- P1 Number tick labels (WART-13): English (`en-US`) formatting fixed in Rust; thousands separators from 10,000 up (`12,500`); no SI suffixes; trailing zeros trimmed; typographic minus `−` (U+2212).
- P2 Date tick labels (WART-14): d3's multi-scale English defaults, fixed in Rust (e.g. `2026`, `March`, `Mar 12`, `12 PM`, `12:30`, `:45`, `.250`); 12-hour clock; no `Intl` in 0.1.
- P3 Title (WART-18): left-aligned over the plot rect.

**Layout and guides**
- P4 Legend (WART-18, WART-31): shown when a chart has 2 or more series; `legend: boolean` on the spec overrides; placed above the plot, left-aligned, wrapping to more rows when entries don't fit.
- P5 Gridlines (WART-19): horizontal (y) gridlines on, vertical (x) off by default; `x.grid` and `y.grid` booleans override.

**Theme (WART-20)**
- P6 Default preset is `light` when `theme` is omitted (not prefers-color-scheme, so output is deterministic); `theme: 'light' | 'dark'`. No per-token overrides in 0.1.
- P7 Tokens:
  - Font: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; tick and legend labels 12px/400, axis labels 12px/500, title 14px/600.
  - Light preset: background `#ffffff`, text `#1f2328`, muted text `#59636e`, axis `#8c959f`, grid `#e6e8eb`.
  - Dark preset: background `#0d1117`, text `#e6edf3`, muted text `#9198a1`, axis `#6e7681`, grid `#262c36`.
  - Lines: series stroke 2px, axis 1px, grid 1px solid.
  - Spacing: 8px base unit; outer padding 16px.
- P8 Palette: Okabe–Ito, which is safe for colour-blind readers, without black: `#0072B2 #E69F00 #009E73 #D55E00 #56B4E9 #CC79A7 #F0E442`. The same palette is used in dark mode. Series beyond the last entry cycle back to the start. `series[i].color` overrides it.

**Line chart**
- P9 Default `curve` is `'linear'`. `'step'` means step-after: the value holds until the next x.
- P10 `y.zero` defaults to `false` for line charts. Histograms always start at zero.
- P11 Default `x.scale` is `'time'` when the x column is a time column, otherwise `'linear'`.
- P12 A value ≤ 0 on a log axis is treated as a gap, with one warning.
- P13 When x is not in non-decreasing order, the series is stable-sorted by x with no error and no warning. Duplicate x values keep their input order.
- P14 Markers: `markers?: boolean` on the spec and on each series, off by default. They are circles of 3px radius in the series colour. An isolated single point, with gaps on both sides, always draws as a marker-sized dot so it stays visible.

**Histogram**
- P15 Default bins: Freedman–Diaconis, falling back to Sturges when the IQR is 0.
- P16 Width bins start at the largest multiple of the width that is ≤ the data minimum (d3 style).
- P17 Values outside explicit thresholds are dropped and counted in one warning.
- P18 At most 1,000 bins; above that, the count is clamped to 1,000 with a warning.
- P19 `y.normalize` defaults to `'count'`. Percent ticks carry a `%` suffix. There is a 1px gap between adjacent bars.

**Interaction and accessibility**
- P20 Default tooltip (WART-38):
  - Line: series colour swatch, series name, x formatted like its axis, and y.
  - Histogram: `[a, b)` (`[a, b]` for the last bin) and the y value.
  - Styling: plain DOM with class `wasmchart-tooltip`, themed through CSS custom properties (`--wasmchart-tooltip-bg`, `-fg`, `-border`).
  - Turning it off: `tooltip: false` on the spec turns it off; hover events still fire.
- P21 Accessible name (WART-41): the `ariaLabel` spec field if set, else the title, else a generated name (`"Line chart"`, `"Histogram"`).

## Working conventions

These apply to every ticket (author decisions, 2026-12-11, within D12/D16):

- **C1 Branch and Linear:** work on the branch named by the Linear issue's `gitBranchName` (read it with the Linear MCP `get_issue`). Move the issue to *In Progress* when work starts, *In Review* when the PR opens, and *Done* when it merges. Delete the remote branch after the merge.
- **C2 Commits and PRs:** Conventional Commits. The PR title, which becomes the squash commit, is `<type>(<scope>): <summary> (WART-n)`, e.g. `feat(core): add band scale (WART-15)`. Types: feat, fix, chore, docs, test, perf, ci, build, refactor. The PR body links the Linear issue and lists any D12 choices made.
- **C3 Lockfiles:** `Cargo.lock` and `pnpm-lock.yaml` are committed. Never commit `target/`, `node_modules/`, `dist/`, `.DS_Store`, `.claude/settings.local.json` or any `.env*`.
- **C4 Versions:** "latest" means the latest stable release on the day work starts, pinned exactly (Rust via `rust-toolchain.toml`, wasm-bindgen with `=`, npm devDependencies without ranges), and recorded in the PR. If the latest version has been out for less than 7 days or conflicts with a pin from an earlier ticket, use the newest version that doesn't.
- **C5 Git or GitHub access fails** (push rejected, no permission, a GitHub setting refused): never force-push or change the remote. Leave the ticket blocked in Linear with a comment saying what failed, and move on (D12).
- **C6 Host targets:** when a criterion names a target triple for a native build, the host triple of the machine running it satisfies it.
- **C7 Scripts:** check scripts fail closed: any error in the command being checked makes the script exit non-zero.
- **C8 Spikes (WART-1, 6, 7, 55):** the report is the deliverable. A documented negative finding is a successful spike: merge the report and close the ticket as Done. Then add a Linear comment on each ticket the finding affects saying it needs re-grooming, and edit only the *Notes* of those ticket files. Never merge a CI step that fails; a reproducer script exits 0 when it ran to completion, and prints the finding.
- **C9 Dependencies not merged yet:** don't stub another ticket's deliverable. If a `depends-on` ticket hasn't merged, wait, and mark the ticket blocked in Linear if you can't start.
- **C10 Workflows needing `main`:** for a `workflow_dispatch` workflow, merge it first, run it with `gh workflow run`, then add the run link in a follow-up PR.

- Tickets: `docs/tickets/<LINEAR-ID>-slug.md`, written with `/groom` (see `CLAUDE.md`).
- The MVP ticket list and dependency graph: `docs/mvp-breakdown.md`.
