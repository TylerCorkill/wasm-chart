---
id: WART-27
title: Build the conformance suite harness
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-27
depends-on: [WART-3, WART-10, WART-16, WART-21, WART-22, WART-24, WART-56]
---

## Why
The promise of two interchangeable packages holds only if every renderer draws the same picture. The conformance suite renders the same cases on Canvas2D, WebGPU and forced WebGL2 and compares each with the SVG snapshot; any difference beyond a small tolerance fails the build. Solved when the empty-axes case passes on all three backends in CI.

## Scope
**In scope**
- Specs under `packages/conformance/tests/` (no Playwright config of its own; they run through the root `playwright.config.ts`, T1): a case loader (`packages/conformance/tests/load-cases.ts`), image comparison (`pixelmatch` + `pngjs` devDependencies of `packages/conformance`, pinned per C4). The test page is WART-56's X15 fixture page (`packages/conformance/page/`, Vite on port 4174, `server.fs.allow` = repo root, its `webServer` entry already in the root config); the spec imports `/packages/conformance/wasm/<pkg>.test.js`, calls its default init with the `.test.wasm` URL and then `fixture_render_scene`; scene JSON and snapshot SVGs are fetched from the same server.
- Case format and the first case `packages/conformance/cases/empty-axes.json`.
- Native side: `crates/wasmchart-render/tests/conformance.rs` renders every case's scene to an SVG snapshot (shapes only) via WART-21's harness, passing the full name `conformance__<name>` (X16: no automatic module prefix) → `tests/snapshots/conformance__<name>.snap` + `conformance__<name>.snap.svg`.
- Fixture export `fixture_render_scene(canvas, scene_json, css_w, css_h, dpr) -> Promise<void>` in WART-56's `fixtures` feature: a thin wrapper in `crates/wasmchart-wasm` that parses the scene, filters out Text marks (labels are DOM), and delegates to WART-22's Canvas2D path under `canvas` or WART-24's GPU path under `gpu` (backend from `set_gpu_backend_pref`, X18). The renderers draw the background, which is part of the comparison. `fixture_render_canvas2d` and `fixture_render_gpu` stay unchanged.
- A `fixtures`-only export `fixture_backend() -> String` (`"canvas2d" | "webgpu" | "webgl2"`) for the annotation.
- CI: no new job; the specs run in WART-10's `browser (<project>)` matrix jobs using the `test-wasm` artifact from the `build` job (X15). Add one `actions/upload-artifact` step, on failure, uploading `packages/conformance/test-results/` as `conformance-<project>`; git-ignore that folder.

**Out of scope**
- Joins/dashes cases (WART-25) and chart cases (WART-30, WART-34): they add case files.
- Text: labels are DOM and are checked by WART-23.
- Real Safari, iOS and previous browser versions (manual release checklist, D20, written in WART-51).

## Behaviour
**Case file** (`packages/conformance/cases/**/<name>.json`):
```json
{ "name": "empty-axes", "width": 640, "height": 400, "dpr": [1, 2],
  "scene": "tests/fixtures/empty-axes.scene.json" }
```
`scene` is either a repo-relative path to a scene JSON (WART-16 format) or an inline scene object. Optional `"tolerance": { "threshold": n, "maxDiffRatio": n }` with a required `"why"` string when present. Later tickets add `"spec"` cases for real charts.

**Projects**: none added (T1). Each spec parametrises over **package**: `canvas` (Canvas2D, `canvas.test.wasm`) and `gpu` (`gpu.test.wasm`, `backend: 'auto'`), loaded by importing the `<pkg>.test.js` glue on the X15 fixture page (raw `fixture_render_scene` export, X15). The gpu backend follows the project: WebGPU in `chromium-webgpu`, WebGL2 in `chromium-webgl2` (the forced-WebGL2 lane), whatever `'auto'` resolves to in `firefox`/`webkit`; the spec records it as a Playwright annotation. `chromium-webgpu` is non-gating while the runner has no WebGPU adapter; `firefox`/`webkit` are non-gating until WART-51 (X13). A case skipped in a project uses `test.skip` with a linked WART Linear issue. WART-51 later adds a per-project `metadata.toleranceMultiplier` (≤ 2, applied to `maxDiffRatio`); the loader reads it if present (default 1).

**Per case × DPR × package × project**:
1. The page is opened with `deviceScaleFactor` = dpr; the scene renders into a `<canvas>` of `width×height` CSS px.
2. The same page shows the committed `conformance__<name>.snap.svg` as an `<img>` at the same CSS size (shapes only, `SvgOptions { text: false }`).
3. Playwright element screenshots of both (device pixels).
4. Compare with `pixelmatch` (threshold 0.1, `includeAA: false`). **Pass** when mismatched pixels ≤ 0.5% of the image, unless the case overrides it.
5. On failure, write `actual.png`, `expected.png`, `diff.png` to `packages/conformance/test-results/<case>/<project>-<package>@<dpr>/`.

- A missing snapshot fails with a message telling the developer to run `cargo test` and `cargo insta review`.
- Command: `pnpm build:wasm:test && pnpm exec playwright test packages/conformance` (root config). `pnpm --filter @wasmchart/conformance test` is an alias for it: the package script is `"test": "pnpm -w build:wasm:test && pnpm -w exec playwright test packages/conformance"`.

**Implementation details (round 1)**
- **Cases (Rust)**: the case's `width`/`height` must equal the scene size; `conformance.rs` panics if they differ. Snapshot name = the case's `name` (kebab-case), unique across all of `cases/**`. Inline scenes are used as is; a string scene is a repo-relative path. A `spec` key is rejected with "not supported yet".
- **WebGPU lane**: in `chromium-webgpu`, no adapter → record the annotation and `test.skip` linking WART-51 (no new issue); an adapter but backend `webgl2` → fail.
- **DPR**: one `test.describe` per DPR with `test.use({ deviceScaleFactor })`. A size mismatch between screenshots fails with a clear message.
- **Sequencing**: the fixture sizes the backing store from `css × dpr`; the spec awaits the render promise, then `img.decode()`, then two `requestAnimationFrame`s before screenshots.
- **Tolerance**: ratio of `width·dpr × height·dpr` pixels. An override replaces either value (omitted keys fall back to the default); no upper limit. `metadata.toleranceMultiplier` (T1) applies to `maxDiffRatio` only.
- **Loader error**: TS only. `packages/conformance/tests/load-cases.test.ts` (Vitest) asserts `Error` with message `case "<name>": tolerance requires a "why" string`.
- **Failure artifacts**: PNGs written with `fs` to the stated path.
- **Snapshots**: commit `conformance__empty-axes.snap` and `.snap.svg` (via `cargo insta accept`) in this PR.
- WART-51's draft mention of its own Playwright config is stale; T1 wins. One `minor` changeset naming both packages (X12: `wasmchart-wasm` gains `fixture_render_scene`/`fixture_backend`).

**Round 2 details**
- **Scene paths** in case files are relative to the repo root: Rust resolves them via `CARGO_MANIFEST_DIR/../..`, TS from the repo root found by walking up from the loader.
- **Vitest**: the root config already globs `packages/*/tests/**/*.test.ts`; no new config. Playwright picks up only `*.spec.ts`.
- **Broken-renderer proof**: the throwaway PR is closed unmerged and its branch deleted; the run and artifact links go in the real PR.
- Pixelmatch uses `includeAA: false` with the 0.5% default; if `empty-axes` exceeds it, D12's simplest option applies and is explained in the PR. `fixture_backend()` is called once per spec after init and the backend preference. The upload path is `packages/conformance/test-results/` from the repo root.

**Round 3 details**
- **Tolerance units**: `maxDiffRatio` is a fraction (default `0.005`); `threshold` is pixelmatch's 0–1 value (default `0.1`); `metadata.toleranceMultiplier` multiplies `maxDiffRatio` directly.
- **No-adapter detection**: the page calls `navigator.gpu?.requestAdapter()` before init; a missing `navigator.gpu` or a null adapter → skip (linking WART-51); a non-null adapter with `fixture_backend() === 'webgl2'` → fail.
- **Annotation**: `{ type: 'backend', description: 'canvas2d' | 'webgpu' | 'webgl2' }`, also for the canvas package.
- **Loader validation**: clear `case "<name>": …` errors for `name` not equal to the file's basename or not kebab-case, an empty `dpr` array, non-positive `width`/`height`, a duplicate `name` across `cases/**`, and a missing scene file. Rust applies the checks it already lists.
- **Isolation**: each case × DPR × package test does a fresh `page.goto` and creates a new canvas.
- The `<img>` and `<canvas>` sit at the same position on a white page with no margin and are screenshotted as elements. Vitest is already a root devDependency. `pixelmatch`/`pngjs` pinned exactly (C4). The upload step uses `if: failure()` and `if-no-files-found: ignore`.

## API
No public API change. The `fixtures` feature never ships in published builds (asserted in WART-22).

## Acceptance criteria
- [ ] `empty-axes` passes for packages `canvas` and `gpu` at DPR 1 and 2 in the `chromium-webgl2` CI job (gpu → WebGL2) and in `chromium-webgpu` (gpu → WebGPU) where an adapter exists; results in `firefox` and `webkit` are reported (non-gating, X13).
- [ ] A deliberately broken renderer (e.g. Canvas2D drawing gridlines 1 px off, on a throwaway branch) makes the suite fail and upload `diff.png` (link in the PR description).
- [ ] A case with `tolerance` but no `why` fails to load with a clear error.
- [ ] Adding a case is one JSON file plus `cargo test` / `cargo insta accept`; documented in `packages/conformance/README.md`.

## Testing
Playwright specs in `packages/conformance/tests/`, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13); native `cargo test` for snapshots.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `packages/conformance/README.md`: case format, tolerance rule, how to update snapshots, how to read diff artifacts
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: What is compared? → A: Each backend's render with the same SVG snapshot within a pixel tolerance; a difference fails the build. (repo: docs/architecture-plan.html, "Testing layers")
- Q: Which scene for the first case? → A: WART-16's hand-written `tests/fixtures/empty-axes.scene.json`; so this depends on WART-16, not WART-19. (repo: docs/decisions.md A2)
- Q: How is WebGL2 forced? → A: By the `chromium-webgl2` project (WebGPU really unavailable); the gpu package runs with `backend: 'auto'`. (repo: docs/decisions.md T1)
- Q: Which browsers? → A: Playwright Chromium, Firefox, WebKit on every PR; real Safari/iOS and previous versions via the manual release checklist. (repo: docs/decisions.md D20)
- Q: Headless WebGPU flakiness? → A: WART-10 pins Chromium flags and keeps a WebGL2-only lane. (repo: docs/mvp-breakdown.md, Known risks)
- Q: GPU library? → A: wgpu; re-groom if dropped after WART-7. (repo: docs/decisions.md D11)
- Q: Tolerance? → A: pixelmatch threshold 0.1, AA pixels ignored, ≤ 0.5% mismatched pixels; overrides need a written `why`. (author)
- Q: WebGPU missing in a browser? → A: The gpu package falls back to WebGL2 under `'auto'`; nothing is skipped for that reason. (repo: docs/decisions.md T1/D5)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its `<pkg>.test.js` glue on the X15 fixture page for raw `fixture_*` exports; public-API tests use the page's glue alias and `init({ wasm })` (X7). (repo: docs/decisions.md X7, X15)
- Q: Test page, port, glue import (B1)? → A: WART-56's X15 fixture page. (repo: docs/decisions.md X15)
- Q: `fixture_render_scene` vs the existing exports (B2)? → A: A wrapper delegating to them; they stay unchanged. (repo: docs/decisions.md X14, junior default)
- Q: Text marks and background (B3)? → A: The wrapper filters out Text and the renderer draws the background. (author)
- Q: Failure artifacts (B4)? → A: Written by hand; one upload step `conformance-<project>`; folder git-ignored. (repo: docs/decisions.md X14, junior default)
- Q: Snapshot naming (B5)? → A: Caller passes `conformance__<name>` explicitly (X16); the rest of the case handling as in the body. (repo: docs/decisions.md X16 / junior default)
- Q: CI order for the test wasm (C9)? → A: `test-wasm` artifact from the build job. (repo: docs/decisions.md X15)
- Q: WebGPU lane, backend read, DPR setup, sequencing, tolerance, loader error, WART-51 config, package script, snapshot commit (C1–C8, C10)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Issue for the no-adapter skip (round 2 C1)? → A: Reuse WART-51; no new issue. (author)
- Q: Scene path base, Vitest config, throwaway PR handling (round 2 C2–C4)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages (supersedes "no changeset"). (repo: docs/decisions.md X12)
- Q: Tolerance units, no-adapter detection, annotation shape, loader validation, test isolation (round 3 C1–C5)? → A: As in *Round 3 details*. (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- pixelmatch: https://github.com/mapbox/pixelmatch
- WART-19 regenerates `empty-axes.scene.json` from real guides; if the fixture changes, its conformance snapshot is re-accepted in that PR (A2).

## Grooming log

### Round 1
- B1 → X15 (repo)
- B2 → wrapper (junior default)
- B3 → wrapper filters Text, draws background (author)
- B4 → junior guess (junior default)
- B5 → junior guess with X16 naming (repo/junior default)
- C1–C10 → junior guesses (C9 via X15)

### Round 2
- C1 → reuse WART-51 (author)
- C2–C4 → junior guesses (junior default)
- Global: changeset (X12) replaces "No changeset"

### Round 3
- C1–C5 → junior guesses (junior default)
- Assumptions made explicit

### Round 4: READY
