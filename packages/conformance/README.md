# wasmchart-conformance

Private package with the shared fixture page (X15) and the cross-renderer conformance suite (WART-27).

The suite draws every case with each package (`canvas`: Canvas2D, `gpu`: wgpu with `backend: 'auto'`) and compares the pixels with the committed SVG snapshot of the same scene. Text is left out of both (labels are DOM, WART-23). The specs run in the root Playwright projects (`chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit`), so the `gpu` package uses WebGPU in `chromium-webgpu` and WebGL2 in `chromium-webgl2`. Each result carries a `backend` annotation (`canvas2d`, `webgpu` or `webgl2`). `chromium-webgpu` skips the `gpu` package when the browser has no WebGPU adapter (WART-51); `firefox` and `webkit` are non-gating until WART-51.

```sh
pnpm --filter wasmchart-conformance test      # builds the test wasm, then runs the specs
# or: pnpm build:wasm:test && pnpm exec playwright test packages/conformance --project=chromium-webgl2
```

## Adding a case

1. Add `packages/conformance/cases/<name>.json` (kebab-case, the file name equals `name`; sub-folders are fine, names are unique across all of `cases/**`):

   ```json
   { "name": "empty-axes", "width": 640, "height": 400, "dpr": [1, 2],
     "scene": "tests/fixtures/empty-axes.scene.json" }
   ```

   `scene` is a path relative to the repo root to a scene JSON, or an inline scene object. `width`/`height` are CSS px and must equal the scene's size.
2. Run `cargo test -p wasmchart-render --features testing`. It writes `tests/snapshots/conformance__<name>.snap` and `.snap.svg` (shapes only); review them with `cargo insta review` (or `cargo insta accept`) and commit both files.
3. Run the specs. A case without a snapshot fails with a message saying so.

## Tolerance

A test passes when pixelmatch (`threshold` 0.1, anti-aliased pixels ignored) finds at most 0.5% of the image's device pixels (`width*dpr` x `height*dpr`) different. A case may replace either value:

```json
"tolerance": { "threshold": 0.15, "maxDiffRatio": 0.01, "why": "Why this case needs more" }
```

`why` is required; a case without it fails to load (`case "<name>": tolerance requires a "why" string`). `maxDiffRatio` is a fraction. A Playwright project may set `metadata.toleranceMultiplier` (at most 2, WART-51), which multiplies `maxDiffRatio`.

A 0.5% budget is sparse: on `empty-axes` a 1 px shift of every line stays inside it at 1x. It catches larger drift, missing marks and wrong colours; tighten per case once a case shows it is too loose.

## Reading a failure

On failure the spec writes `actual.png`, `expected.png` and `diff.png` (changed pixels in red) to `packages/conformance/test-results/<case>/<project>-<package>@<dpr>/`. CI uploads that folder as the artifact `conformance-<project>` (failed runs only). `actual.png` is the renderer's canvas, `expected.png` the SVG snapshot, both in device pixels.

## Simulating a GPU loss

`chart[Symbol.for('wasmchart.test')].loseDevice()` (`@wasmchart/gpu` only, test hook, not in the `.d.ts`) destroys the page's WebGPU device, or loses and restores the shared WebGL2 context; every chart redraws from its built scene and `whenRendered()` waits for that draw (`tests/gpu-loss.spec.ts`).

## Browsers and projects

The root `playwright.config.ts` has exactly four projects (T1); every spec runs in all of them unless it says otherwise. `chromium-webgpu`, `chromium-webgl2` and `webkit` are required `browser (<project>)` checks on main; `firefox` stays non-gating because the CI runners have no WebGL2 for it, so the gpu package cannot start there.

| Project | Engine | `gpu` package backend | `toleranceMultiplier` |
| ------- | ------ | --------------------- | --------------------- |
| `chromium-webgpu` | Chromium, software WebGPU adapter | `webgpu` | 1 |
| `chromium-webgl2` | Chromium, `--disable-features=WebGPU` (the no-WebGPU lane) | `webgl2` | 1 |
| `firefox` | Firefox | whatever draws (`webgl2` where the runner has it) | 1 |
| `webkit` | WebKit | whatever draws | 1 |

The `canvas` package always draws with `canvas2d`. A project may set `metadata.toleranceMultiplier` (at most 2, commented in the config), which multiplies the per-case `maxDiffRatio` only. `tests/no-webgpu.spec.ts` runs only in `chromium-webgl2` and proves the WebGL2 path when WebGPU is really unavailable.

Specs import `test` and `expect` from `tests/fixtures.ts`. Its automatic fixture records, for every test that creates a chart through the public API, a `backend` annotation (`canvas2d`, `webgpu` or `webgl2`) in the HTML report, or `backend-missing` when a chart never reported one. It waits at most 2 s per chart for the first frame and never fails a test. `createChart` feeds it through a symbol-keyed array on the page (`Symbol.for('wasmchart.testCharts')`), set only by the fixture.

Every `browser (<project>)` job uploads `playwright-<project>` (HTML report and `test-results/`) on every run. Rust's `wasm-bindgen-test` runs in Chrome and Firefox (`wasm-bindgen-test (chrome|firefox)`). Safari, iOS Safari and previous versions are manual: `docs/release-checklist.md`.
