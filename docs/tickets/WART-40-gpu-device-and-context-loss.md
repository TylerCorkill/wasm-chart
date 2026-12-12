---
id: WART-40
title: Recover from GPU device loss and WebGL context loss
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-40
depends-on: [WART-10, WART-24, WART-26, WART-27, WART-28, WART-36, WART-39, WART-56]
---

## Why
GPU drivers reset, tabs get backgrounded on mobile, and browsers drop WebGL contexts under pressure. Today a lost device leaves every `@wasmchart/gpu` chart on the page blank. Done when charts redraw by themselves after a loss, on the same backend, from the scene the core already keeps.

## Scope
**In scope**
- `crates/wasmchart-render` (feature `wgpu`): rebuild the shared state from WART-26 (`GpuShared`: device, pipelines, bind group layouts, buffers) and each chart's surface after a loss, then re-render each chart's retained scene (render stage only).
- `crates/wasmchart-wasm` `Handle`: keeps the last `Scene` produced by stage 7 (a `last_scene` field, replaced on every stage-7 run) so recovery can re-render without re-running stages 2–7. If WART-28/36 already store it, reuse that field. (author, round 2)
- `crates/wasmchart-wasm` (feature `wgpu`): page-level exports (not per chart) `gpu_shared_device() -> JsValue` (the shared `GPUDevice` on WebGPU, `null` on WebGL2), `gpu_shared_gl_canvas() -> JsValue` (the shared WebGL2 `OffscreenCanvas`, `null` on WebGPU) and `gpu_recover() -> Promise<bool>` (one attempt: new adapter/device or restored GL resources, rebuild `GpuShared`, reconfigure all live surfaces, re-render each live chart's `last_scene`). (junior default, round 2)
- `packages/gpu` / `packages/api` GPU glue: listen for `GPUDevice.lost` (WebGPU) and `webglcontextlost` / `webglcontextrestored` on the shared WebGL2 context's canvas (WART-26), and drive recovery for every non-destroyed chart in the document. The JS glue attaches the listeners to the objects returned by the exports above and runs the retry loop; `simulatedLoss` is a module-level `let` in `packages/gpu`. The recovery registry is a page-global list of live charts; `destroy` removes a chart from it, and recovery covers every chart in it, however many were created concurrently. (junior default, round 2)
- The gpu package's test hook (X7, WART-36) gains `loseDevice(): void`. The canvas package's hook does not get it. Undocumented except a line in `packages/conformance/README.md`.
- Warning W050 (X1 range) in `docs/warnings.md`.

**Out of scope**
- Switching backend at runtime: the backend is fixed for the page; recovery stays on the same backend (X9).
- Canvas2D `contextlost`/`contextrestored`.
- Recovering from a wasm trap; moving charts to the canvas package.
- Charts in iframes or other documents.

## Behaviour
- **WebGPU:** when the shared device's `lost` promise resolves with `reason !== 'destroyed'`, or with `'destroyed'` while the module-level `simulatedLoss` flag is set, recovery starts: request a new adapter and device, rebuild `GpuShared`, reconfigure every live chart's canvas context, and re-render each chart's last scene. Stages 2–7 do not run. The flag is set by `loseDevice()` just before `device.destroy()` and cleared when the `lost` handler runs. (junior default)
- **WebGL2:** on `webglcontextlost` call `preventDefault()`; on `webglcontextrestored`, drop all references to the old GL resources, rebuild them on the restored context, and re-render every live chart. If no restore event ever comes, charts stay blank with no warning and no timeout. (junior default)
- **Attempts** (WebGPU): one attempt = one `requestAdapter` + `requestDevice` + rebuild. Attempts run back to back with no delay; at most 3 per **loss episode**. The counter resets to 0 after a successful rebuild, so a later loss gets 3 fresh attempts. A loss during recovery (the new device is lost mid-attempt) continues the same episode, so there are never more than 3 attempts in total for it. After the third failure, recovery is given up for the page, permanently: `warnPage('W050', 'GPU lost and could not be recovered')` (X1, D22; printed as `[wasmchart W050] GPU lost and could not be recovered`, once per page), charts stay blank, and later losses are not handled. After a successful recovery the new device gets its own `lost` listener. For WebGL2, each `webglcontextrestored` + rebuild is one attempt; a rebuild fails if any GL resource creation returns an error or the restored context is lost again; 3 failed rebuilds give up the same way. The WebGL2 give-up path is implemented but has no fault-injection test. (junior default; episode rule: junior default, round 2)
- **Backend never changes** (X9): with `'auto'` resolved to WebGPU, a failed recovery does not fall back to WebGL2; it retries and then gives up. `chart.backend` keeps its value.
- **During a loss:** `update`/`setData` never throw because of the loss; their stages run (WART-36), rendering is skipped and the chart stays dirty, and the new scene is drawn after recovery (one coalesced render per chart). Charts created during a loss have `backend === null` until they first draw. The recovery draw raises `render` by exactly 1 per chart and leaves `marks` unchanged.
- **After give-up:** `createChart` returns normally (no throw, no `init` rejection) and the chart stays blank. Its `whenRendered()` never resolves; this is a deliberate exception to X7's "resolves immediately if nothing is pending", only for the given-up state. (junior default; round 2)
- **Zero-size or detached charts** keep WART-26's skip rule: their surfaces are reconfigured, nothing is drawn. (junior default)
- **`loseDevice()`** sets a pending-recovery state synchronously, so `whenRendered()` called right after it waits for the post-recovery draw. WebGPU: sets `simulatedLoss` and calls `device.destroy()`. WebGL2: on the shared offscreen context, `WEBGL_lose_context.loseContext()`, then `restoreContext()` after one task; if the extension is absent it logs `console.error` and does nothing. (junior default)
- No public API change; no events.

## API
No public API change. Hook addition (gpu package only, not in `.d.ts`): `chart[Symbol.for('wasmchart.test')].loseDevice(): void`. No trimming impact.

## Acceptance criteria
Fixtures from `tests/fixtures/gen.ts` (X11); public API and test wasm on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15). "Redraw" = WART-27's pixelmatch comparison (its threshold, `includeAA` and max mismatch ratio) of each canvas element's screenshot before and after (WART-27 values: threshold 0.1, `includeAA: false`, at most 0.5% mismatched pixels; canvas element only, not the DOM label layer), plus `render` +1 for that chart.
- [ ] `chromium-webgpu`: a line chart and a histogram; `loseDevice()`, `await whenRendered()`; both redraw; `parse`, `ingest`, `transform`, `layout` unchanged.
- [ ] `chromium-webgl2`: the same via `WEBGL_lose_context`.
- [ ] 30 public-API `createChart` line charts (backend `'auto'`) on the X15 fixture page, built like WART-26's many-charts case but not using `many.html` or the raw `fixture_render_gpu` export, redraw after one loss in both projects, and no "too many active WebGL contexts" message appears in the console at any time during the test, recovery included.
- [ ] `chromium-webgpu` only: `setData` called while lost (the test holds the loss by stubbing `navigator.gpu.requestAdapter` to return a promise it resolves later): after recovery the chart shows the new data (`svg()` hook and pixels). In `chromium-webgl2` this test is `test.skip` with a linked WART issue (T1), since the loss cannot be held there.
- [ ] `chromium-webgpu`: two losses in a row, each followed by `whenRendered()`, both redraw (counter reset after success).
- [ ] With `requestAdapter` stubbed (installed after `init` and the first draw, just before `loseDevice()`) to resolve `null` (WebGPU): exactly 3 adapter requests counted from the stub, exactly one `[wasmchart W050]` warning (console spy over the whole test), no WebGL2 context created, `backend` still `'webgpu'`; with `init({ warnings: false })`, no warning.
- [ ] `docs/warnings.md` lists W050 in the X1 table format: Message `GPU lost and could not be recovered`, When `GPU device or context lost and 3 recovery attempts failed (once per page)`, Added by `WART-40`.

## Testing
Playwright specs in `packages/conformance/tests/` through the root config (T1), gpu package only, in `chromium-webgpu` and `chromium-webgl2`. `chromium-webgpu` is non-gating while CI has no WebGPU adapter (T1). Firefox/WebKit via WART-51.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on `backend` notes it never changes after a loss
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12: this ticket changes `wasmchart-wasm` and `wasmchart-render`)
- [ ] `packages/conformance/README.md` has one line on the gpu hook's `loseDevice()`
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Does recovery switch backend? → A: no; same backend; give up after retries (repo: docs/decisions.md X9)
- Q: Does wgpu stay? → A: written assuming yes; re-groom if dropped (repo: docs/decisions.md D11)
- Q: Worker rendering? → A: not in the MVP (repo: docs/decisions.md D14)
- Q: Warning? → A: W050 via `warnPage`, silenced by `warnings: false` (repo: docs/decisions.md X1, D22)
- Q: Simulated vs real loss? → A: module flag set by `loseDevice()`; recover on `reason !== 'destroyed'` or flag set (junior default)
- Q: Retry rule? → A: 3 back-to-back attempts per loss, per page; then give up for good (junior default)
- Q: WebGL2 with no restore event? → A: stays blank, no warning, no timeout (junior default)
- Q: Charts created/updated during a loss or after give-up? → A: as in Behaviour (junior default)
- Q: Is the scene retained; what re-runs? → A: retained; render only (junior default)
- Q: `loseDevice` vs `whenRendered` race? → A: pending-recovery state set synchronously (junior default)
- Q: How are "redraw" and tolerance checked? → A: WART-27 pixelmatch per canvas + `render` counter (junior default)
- Q: Hook in the canvas package? → A: no `loseDevice` there (junior default)
- Q: Changeset? → A: one `minor` naming canvas and gpu, since `wasmchart-wasm`/`wasmchart-render` change (repo: docs/decisions.md X12; author, round 2)
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Harness for the 30-chart test? → A: 30 `createChart` charts on the X15 page, not `many.html` (junior default, round 2)
- Q: Attempt counter per loss or per page? → A: per loss episode, reset on success; loss during recovery continues the episode; give-up permanent (junior default, round 2)
- Q: `setData` during a held loss in WebGL2? → A: WebGPU-only; skipped in `chromium-webgl2` with a linked issue (junior default, round 2)
- Q: Is the last `Scene` retained? → A: yes, the wasm `Handle` keeps it (added here if missing) (author, round 2)
- Q: Where do listeners live? → A: page-level Rust exports for the shared device / GL canvas and one recovery attempt; JS glue attaches listeners and loops (junior default, round 2)
- Q: W050 row text? → A: as in the criterion (junior default, round 2)
- Q: What does the 3-request count include? → A: only calls after the stub is installed, just before `loseDevice()` (junior default, round 2)
- Q: WebGL2 failed rebuild? → A: resource creation error or context lost again; implemented, not fault-injection tested (junior default, round 2)
- Q: `whenRendered()` after give-up? → A: never resolves, deliberately; `createChart` returns normally (junior default, round 2)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan "GPU rendering · Startup and device loss".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: missing dependencies → T2
- B2: simulated vs real loss → junior default (X14)
- B3: retry rule → junior default (X14)
- B4: WebGL2 recovery failure → junior default (X14)
- B5: fallback WebGPU → WebGL2 → X9 (no backend switch)
- B6: recovery-time behaviours → junior default (X14)
- B7: retained scene, no re-ingest → junior default (X14)
- B8: simulated WebGL2 loss → junior default (X14)
- B9: checkable criteria → junior default (X14)
- B10: warning code → X1 (W050 via `warnPage`)
- C1: does wgpu stay → D11
- C2: shadow roots, iframes, detached canvases → junior default (X14)
- C3: zero-size and hidden charts → junior default (X14)
- C4: WebGL context count during recovery → junior default (X14)
- C5: documenting `loseDevice()` → junior default (X14)
- C6: changeset → X12
- C7: canvas package hook → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: 30 `createChart` charts on the X15 page → junior default
- B2: attempts per loss episode, reset on success → junior default
- B3: held-loss `setData` test WebGPU-only → junior default
- B4: `Handle` keeps the last `Scene` → author override; changeset now names both packages (X12 global rule)
- C1: page-level Rust exports for device / GL canvas / one recovery attempt; JS drives listeners → junior default
- C2: W050 row text → junior default
- C3: adapter count only after the stub → junior default
- C4: WebGL2 give-up implemented, untested → junior default
- C5: `whenRendered()` never resolves after give-up, deliberate → junior default
- Assumptions made explicit: WART-27 pixelmatch values; `render` +1, `marks` unchanged; page-global registry; new `lost` listener after recovery; README line; W050 via `warnPage`; render skipped while lost

### Round 3: READY
