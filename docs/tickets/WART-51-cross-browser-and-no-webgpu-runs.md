---
id: WART-51
title: Run tests across Chrome, Firefox and WebKit, plus a no-WebGPU run
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-51
depends-on: [WART-9, WART-10, WART-27, WART-36, WART-37, WART-38, WART-39, WART-40, WART-41, WART-42, WART-56]
---

## Why
The baseline (D5) includes Firefox and Safari, and WebGPU must never be required. WART-10 already runs the single root Playwright config in four lanes (T1), but `firefox` and `webkit` are non-gating until this ticket (X13). Done when the browser suites pass and are required in all gating lanes, the no-WebGPU lane proves the WebGL2 path, Rust's `wasm-bindgen-test` runs in real browsers, and what CI cannot cover has a written manual checklist (D20).

## Scope
**In scope**
- **No new Playwright config and no new projects** (T1). Changes to the root `playwright.config.ts` are limited to `metadata.toleranceMultiplier` on projects (default `1`, at most `2`), with a comment for any value above 1. There is no `packages/conformance/playwright.config.ts`.
- WART-27's comparison helper reads `testInfo.project.metadata.toleranceMultiplier ?? 1` and multiplies `maxDiffRatio` only (the per-case value, default or override); `threshold` is unchanged. WART-27 owns that code; if its helper turns out not to read the metadata, this ticket adds the read. Multipliers stay at 1 except where a measured cross-browser diff forces a value up to 2 (hard ceiling: a test needing more is skipped with a Linear issue instead), and the config comment quotes the measured diff. (junior default, round 2)
- Fixes for whatever fails in `firefox` and `webkit` (code or test fixes). If a single test can't be fixed, `test.skip` with a newly created WART Linear issue linked in the skip message and a code comment (T1).
- Make `firefox` and `webkit` gating (X13): set their matrix `gating: true` in WART-10's `ci.yml` and add `browser (firefox)` and `browser (webkit)` to the required checks in `scripts/protect-main.sh`, then re-run it.
- **No-WebGPU lane** = the existing `chromium-webgl2` project (`--disable-features=WebGPU`, WebGPU really unavailable; T1). New spec `packages/conformance/tests/no-webgpu.spec.ts`, run only in `chromium-webgl2` (other projects: `test.skip` naming this lane and linking WART-51).
- Backend recording, in **WART-27's annotation shape** `{ type: 'backend', description: 'canvas2d' | 'webgpu' | 'webgl2' }`, recorded for both packages (canvas as `'canvas2d'`) (coordinator, round 2; WART-27):
  - `packages/conformance/tests/fixtures.ts` exports `test` (Playwright `test.extend` with an `auto: true` fixture `recordBackends`) and `expect`; existing public-API specs change only their import line to `./fixtures`. Raw-export specs keep WART-27's own `fixture_backend()` annotation, which uses the same shape.
  - Mechanism: the fixture runs `page.addInitScript(() => { globalThis[Symbol.for('wasmchart.testCharts')] = []; })`. `packages/api`'s `createChart` pushes each handle into `globalThis[Symbol.for('wasmchart.testCharts')]` when that value is an array (symbol-keyed, not in `.d.ts`, a no-op otherwise). After the test body, the fixture awaits each non-destroyed chart's X7 `whenRendered()` (reached through `chart[Symbol.for('wasmchart.test')]`, not a public method), **bounded to 2 s** with `Promise.race` against a timer, because WART-40's given-up state never resolves it. Whether it resolved or timed out, it then reads the public `chart.backend` (WART-39), whose values are already exactly `'canvas2d' | 'webgpu' | 'webgl2' | null`, so no mapping is needed. Each non-null value is added as `{ type: 'backend', description: value }` (one annotation per distinct value per test). A chart whose `backend` is still `null` gets no `backend` annotation; the fixture adds `{ type: 'backend-missing', description: '<pkg>' }` instead and does not fail the test (also after a 2 s timeout; the fixture never fails a test; round 3). A test creating no chart adds nothing. Covers every page that loads the packages through the X15 fixture page (X7); charts created by `<wasm-chart>` go through `createChart` and are recorded too. (junior default, round 2)
- `wasm-bindgen-test` CI job `wasm-bindgen-test (<browser>)`, matrix `chrome`, `firefox`: `wasm-pack test --headless --<browser> crates/wasmchart-wasm --features canvas,fixtures` (one command per browser; no `gpu` run). `wasm-pack` pinned exactly (C4; pin in a workflow `env` var, recorded in the PR), installed with `cargo install wasm-pack --version <pin> --locked`; `wasm-bindgen-cli` is installed at the `Cargo.lock` version as the `build` job does, so wasm-pack uses it instead of downloading its own. No `needs`; uses the runner's preinstalled Chrome and Firefox. If `crates/wasmchart-wasm` has no `#[wasm_bindgen_test]` yet, add one that calls `version()`; tests present when work starts (e.g. WART-28/32/35's) are run, and tests added later are their own ticket's job. A Firefox-only failure gets `#[ignore = "WART-nn"]` with a new Linear issue. Both jobs are added to the required checks. (junior default, round 2)
- Playwright HTML report (`playwright-report/` and `test-results/`) uploaded with `if: always()`, one artifact per `browser (<project>)` job (`playwright-<project>`; WART-10 uploads on failure only today; default retention).
- `docs/release-checklist.md` (new, D20).
- `packages/conformance/README.md`: a "Browsers and projects" section.

**Out of scope**
- Smoke apps in other browsers (WART-48–50 stay on Chromium).
- Speed per browser (WART-52, D17).
- Automating real Safari, iOS Safari or previous browser versions (manual, D20); Edge in CI (Chromium covers the engine).
- Playwright `retries` (WART-10's setting stands); the Playwright version (WART-10's pin stands).

## Behaviour
- Test set: every spec the root config matches (WART-10's `testMatch`); smoke-harness specs register nothing without `SMOKE_URL` (WART-48).
- Per project, specs parametrise over package (T1). The gpu package uses `backend: 'auto'`: `chromium-webgpu` expects `webgpu`, `chromium-webgl2` expects `webgl2`, `firefox`/`webkit` accept whatever backend draws and record it.
- If the gpu package can't initialise at all in `firefox` or `webkit` on the runner (Ubuntu 24.04, no GPU, Playwright's bundled builds, software WebGL2), or a whole spec file can't pass there, that is an acceptance-criterion failure: merge everything else (fixes, wasm-bindgen-test jobs, checklist, README, report artifacts, the fixture), but leave that browser non-gating (no `gating: true` flip and no `protect-main.sh` addition for it), open a Linear issue, and leave WART-51 blocked with a comment (D12, C5). No blanket skip. (junior default, round 2)
- `no-webgpu.spec.ts` (gpu package only, on the X15 fixture page via the public API, X7) has four tests, **each on a fresh page**: (1) `navigator.gpu === undefined || (await navigator.gpu.requestAdapter()) === null`; (2) after `init({ wasm: <gpu.test.wasm> })` a gpu line chart draws with `chart.backend === 'webgl2'` and `isSupported()` is `true`; (3) after `init({ wasm, gpu: { backend: 'webgl2' } })` `isSupported()` is `true`; (4) `init({ wasm, gpu: { backend: 'webgpu' } })` rejects and `isSupported()` on that same page is then `false` (A4, WART-39). The file starts with `test.skip(({}, testInfo) => testInfo.project.name !== 'chromium-webgl2', 'no-WebGPU lane only (chromium-webgl2), WART-51')`. (junior default, round 2)
- **`docs/release-checklist.md`**: checkboxes for current and previous versions of Chrome, Edge, Firefox, Safari on macOS and iOS Safari (no device models):
  1. Start the playground (WART-9's command); with `@wasmchart/canvas` and `@wasmchart/gpu`, line and histogram draw; note `chart.backend`.
  2. Hover shows the tooltip; resize the window; change DPR (zoom or another display) and check sharpness.
  3. A `<wasm-chart>` page from the auto entry draws: the playground's element page (WART-42) if it exists; otherwise the checklist contains a minimal static HTML snippet loading `@wasmchart/canvas/auto` from the built `dist/` and setting `el.spec` on one `<wasm-chart>`.
  4. Record browser, version, OS, device, date and result in the results table at the bottom (committed empty). The device column is for the results table only; the browser checkboxes name no device models. (round 2: junior default)
  It says it is run before each release by whoever prepares it, and the filled table is committed. No CI check.

## API
No public API change.

## Acceptance criteria
- [ ] `browser (chromium-webgl2)`, `browser (firefox)` and `browser (webkit)` are green on the PR (a pass on WART-10's one retry counts as green); `browser (chromium-webgpu)` is left in whatever gating state WART-10 set (non-gating while CI has no adapter, T1).
- [ ] `firefox` and `webkit` are gating in `ci.yml` and required in `scripts/protect-main.sh` (X13).
- [ ] `no-webgpu.spec.ts` passes in `chromium-webgl2`.
- [ ] `wasm-bindgen-test (chrome)` and `wasm-bindgen-test (firefox)` pass and are required.
- [ ] Every report artifact shows a `backend` annotation in WART-27's shape (`description` one of `canvas2d`, `webgpu`, `webgl2`) for each test that creates a chart, canvas included; checked by opening one report per job, noted in the PR (no script).
- [ ] Every `toleranceMultiplier` is ≤ 2, applies to `maxDiffRatio` only, and is commented in the config.
- [ ] Every `test.skip` added by this ticket links a WART Linear issue.
- [ ] `docs/release-checklist.md` exists with the items above.

## Testing
This ticket is test infrastructure. Verify by running the jobs on the PR. Order (as WART-10): open the PR with `gating: true` and the new jobs, let every new check report green, run `scripts/protect-main.sh`, then squash-merge; if GitHub refuses the protection update, WART-10's ruleset fallback and C5 apply. The test wasm comes from WART-56's `test-wasm` artifact; X15's current build (per-package outDirs flattened into `packages/conformance/wasm/`) leaves the paths unchanged.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `packages/conformance/README.md` "Browsers and projects" lists the four projects, backends and multipliers
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12), since the chart-recording hook in `packages/api` changes both packages; it also covers any other fix to those packages or the wasm crates. A fix to another published package adds that package to the same changeset.
- [ ] Each newly skipped or ignored test has its own new Linear issue in team WART, project MVP 0.1, status `Backlog`
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Which browsers? → A: last two stable Chrome, Edge, Firefox, Safari incl. iOS; WebGPU used where present, never required (repo: docs/decisions.md D5)
- Q: CI vs manual? → A: CI runs Playwright Chromium, Firefox, WebKit; real Safari/iOS and previous versions via `docs/release-checklist.md` (repo: docs/decisions.md D20)
- Q: Playwright config and projects? → A: the single root config with exactly four projects; no new config or projects; no-WebGPU lane is `chromium-webgl2` (repo: docs/decisions.md T1)
- Q: When do Firefox/WebKit become required? → A: when this ticket merges (repo: docs/decisions.md X13)
- Q: How is WebGL2 forced in the gpu package? → A: `init({ gpu: { backend: 'webgl2' } })` (repo: docs/decisions.md A4)
- Q: Tolerance? → A: project `metadata.toleranceMultiplier` ≤ 2 on `maxDiffRatio` only (repo: docs/decisions.md T1; author)
- Q: `wasm-bindgen-test` tool? → A: `wasm-pack test`, pinned exactly (author; repo: docs/decisions.md C4)
- Q: Skips? → A: each links a WART Linear issue (repo: docs/decisions.md T1; author)
- Q: Safari `wasm-bindgen-test`? → A: not in CI; covered by WebKit Playwright and the checklist (author)
- Q: Test wasm? → A: WART-56's test build (repo: docs/decisions.md X15)
- Q: New specs vs edits; gpu unavailable in a browser; job names and required checks; report artifacts; checklist scope; triggers? → A: as in Scope/Behaviour (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Backend annotation shape? → A: exactly WART-27's `{ type: 'backend', description: 'canvas2d' | 'webgpu' | 'webgl2' }`, recorded for canvas too; `chart.backend` already yields these strings, `null` is never written as a `backend` annotation (repo: WART-27; coordinator, round 2)
- Q: How does the fixture see page-side charts? → A: auto fixture with an init script setting a symbol-keyed array that `createChart` pushes to; reads `chart.backend` after `whenRendered()` (junior default, round 2)
- Q: `no-webgpu.spec.ts` isolation and package? → A: gpu only, four tests, a fresh X15 page each (junior default, round 2)
- Q: Firefox/WebKit can't run gpu at all? → A: merge the rest, keep that browser non-gating, ticket blocked with a Linear issue (junior default, round 2)
- Q: wasm-bindgen-test features and CLI? → A: `canvas,fixtures` only; `wasm-bindgen-cli` from `Cargo.lock`; Firefox-only failures `#[ignore]` with an issue (junior default, round 2)
- Q: Who reads `toleranceMultiplier`? → A: WART-27's helper; added here only if missing; values 1 unless a measured diff needs up to 2 (junior default, round 2)
- Q: Checklist auto-entry page and device column? → A: playground element page or an inline snippet; device only in the results table (junior default, round 2)
- Q: Merge order with new required checks? → A: WART-10's order: checks report, `protect-main.sh`, merge (junior default, round 2)
- Q: `chromium-webgpu` gating state; retries? → A: as WART-10 set it; a retry pass counts as green (junior default, round 2)
- Q: How is the annotation criterion checked? → A: manual look at one report per job, noted in the PR (junior default, round 2)
- Q: Missing WART-28/32/35 tests? → A: depends-on is complete; run whatever exists at start (junior default, round 2)
- Q: Skip form in other projects? → A: file-level `test.skip` naming the lane and WART-51 (junior default, round 2)
- Q: How long does the fixture wait for `whenRendered()`? → A: 2 s bounded race; on timeout read `backend`, record `backend-missing` if null, never fail (author, round 3)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed: the `wasm-pack` pin and `Cargo.lock`'s wasm-bindgen-cli version are recorded in the PR (C4); new skip issues use a descriptive title, status Backlog, as in the Definition of done.
- Plan "Testing layers"; known risk: headless WebGPU on software adapters can be flaky.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: configs and projects → T1 (one root config, four projects; no conformance config)
- B2: backend per project → T1
- B3: job layout and required checks → X13; junior default (X14)
- B4: wasm-bindgen-test tool → author: `wasm-pack test`, pinned (C4)
- B5: no-WebGPU mechanism → T1 (`chromium-webgl2`)
- B6: which tests and who writes assertions → T2; junior default (X14)
- B7: tolerance knob → author: project `metadata.toleranceMultiplier` (T1)
- B8: gpu unavailable in Firefox/WebKit → author: skips link Linear issues; junior default (X14)
- B9: test locations → T1
- C1: backend in the report → junior default (X14)
- C2: Playwright version → junior default (X14)
- C3: retries → author: WART-10's setting stands (T1 limits WART-51's config changes)
- C4: checklist scope → junior default (X14)
- C5: triggers → junior default (X14)
- C6: conformance README → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: auto fixture + symbol-keyed chart list pushed by `createChart`; annotation shape aligned with WART-27 (`canvas2d|webgpu|webgl2`, canvas included; `null` never written) → junior default plus coordinator instruction
- B2: `no-webgpu.spec.ts` gpu only, fresh page per test → junior default
- B3: partial merge, failing browser stays non-gating, ticket blocked → junior default
- B4: `wasm-pack test --features canvas,fixtures`, `wasm-bindgen-cli` from `Cargo.lock` → junior default
- C1: WART-27 owns the multiplier read; values ≤ 2 from measured diffs → junior default
- C2: checklist page and device column → junior default
- C3: WART-10 merge order → junior default
- C4: `chromium-webgpu` state untouched; retry pass counts → junior default
- C5: manual check of report artifacts → junior default
- C6: depends-on complete; run existing tests → junior default
- C7: file-level skip form → junior default
- Changeset: now always one `minor` naming canvas and gpu (the recording hook changes `packages/api`)
- X15 note: per-package outDirs flattened; paths unchanged
- Assumptions made explicit: `wasm-pack` pin in a workflow env var; report artifacts on every run; one new Linear issue per skip; Ubuntu 24.04 runner with software WebGL2; multiplier ceiling 2 is hard

### Round 3
Verdict: NOT READY (no blocking questions). Folded:
- C1: `whenRendered()` wait bounded to 2 s; on timeout read `backend`, `backend-missing` if null, never fail → author (guess)
- Assumptions made explicit: X7 hook access; element charts recorded; pins in PR; skip-issue titles

### Round 4: READY
