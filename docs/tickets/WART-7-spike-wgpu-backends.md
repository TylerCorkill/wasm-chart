---
id: WART-7
title: "Spike: wgpu with WebGPU and WebGL2 chosen at runtime"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-7
depends-on: [WART-4]
---

## Why
`@wasmchart/gpu` draws with wgpu: WebGPU where the browser has it, WebGL2 otherwise, chosen at runtime from one build (D5: WebGPU never required). Three things are unproven: that one wasm build can pick the backend at runtime, that many canvases can share one device, and how big `gpu.wasm` becomes (naga on the WebGL2 path is the suspected cost). The owner sets the GPU size limit and decides whether wgpu stays only after seeing that size (D11). Solved when a page clears canvases through wgpu on both backends in Chrome, and the sizes are recorded for the owner.

## Scope
**In scope**
- `crates/wasmchart-render`: feature `wgpu` gains `dep:wgpu` (exact pin `=x.y.z`: the newest wgpu release that builds with the current Rust toolchain and wasm-bindgen pins, see below) with wgpu features `webgpu` and `webgl`; plus `dep:web-sys` / `dep:wasm-bindgen-futures` as needed.
- `crates/wasmchart-wasm` (feature `gpu`): temporary spike exports, all prefixed `spike_` so they are easy to remove later:
  - `spike_gpu_init(force_webgl2: bool) -> Promise<String>`: creates the wgpu `Instance` and one adapter + device, stores them in a `thread_local!`, resolves to `"webgpu"` or `"webgl2"`.
  - `spike_gpu_clear(canvas: web_sys::HtmlCanvasElement, r: f64, g: f64, b: f64, a: f64) -> Result<(), JsError>`: creates (or reuses, keyed by canvas) a surface for the canvas, configures it to the canvas size, clears to the colour, presents.
- Spike page `spikes/wgpu/` (pnpm workspace package `wasmchart-spike-wgpu`, private, Vite dev server; add `"spikes/*"` to `pnpm-workspace.yaml` `packages`): `index.html` + `main.ts` that imports the generated glue `packages/gpu/wasm/gpu.js` directly (the spike exports are not re-exported by the package) and initialises it with `packages/gpu/wasm/gpu.wasm` via `new URL(..., import.meta.url)`; two 300×150 canvases; reads `?backend=webgl2` to force WebGL2; prints `backend: <name>` in a `<pre id="status">`; clears canvas 1 to rgb(255,0,0) and canvas 2 to rgb(0,0,255).
- `spikes/wgpu/check.mjs` (root script `spike:wgpu`): Playwright (Chromium) loads the page in both modes and checks colours.
- Size measurement and `docs/spikes/wgpu.md`.

**Out of scope**
- The real GPU renderer, batching, shaders, MSAA (WART-24/25), shared WebGL2 context across 30 charts (WART-26), device-loss recovery (WART-40).
- Wiring `createChart` in the gpu package to wgpu: WART-9 (A4).
- The public option for forcing WebGL2, `init({ gpu: { backend: 'auto' | 'webgpu' | 'webgl2' } })` (A4): WART-39 (minimal version possibly in WART-9). The spike uses a query parameter.
- CI for the WebGPU lane (WART-10).

**Round 1 additions**
- WebGPU in `web-sys` needs `RUSTFLAGS="--cfg=web_sys_unstable_apis"`; set it for the **gpu** build only (in the gpu entry of `scripts/build-wasm.mjs`, WART-4), never for canvas. Do **not** bump the Rust toolchain or the wasm-bindgen pin: the `canvas.wasm` byte-equality criterion wins. Pick the newest wgpu that builds with the current pins and record the choice (and any newer releases skipped, with the reason) in the PR. If no wgpu version builds with them, the ticket is blocked under D12.
- Device counter: export `spike_gpu_device_count() -> u32` (number of `Device`s created on the page); `#status` shows `backend: <name>` on line 1 and `devices: <n>` on line 2; the check script asserts `devices: 1` in both modes (WebGPU and WebGL2, whichever WebGL2 route is used).
- If the OffscreenCanvas route is needed for WebGL2, `spike_gpu_clear`'s signature stays the same; extra `spike_`-prefixed helpers are allowed.
- Screenshots of both modes are committed next to the doc as `docs/spikes/wgpu-webgpu.png` and `docs/spikes/wgpu-webgl2.png` and linked from it.
- `spikes/wgpu/package.json` holds its own exactly pinned devDependencies (`vite`, `@playwright/test`); `docs/spikes/wgpu.md` lists the install steps (`pnpm install`, `pnpm exec playwright install chrome` if needed).
- On any error from `spike_gpu_init`/`spike_gpu_clear`, the page rejects and shows `error: <message>` in `#status`.

## Behaviour
**Backend choice.** Create the instance with `Backends::BROWSER_WEBGPU | Backends::GL` (or `wgpu::util::new_instance_with_webgpu_detection`, whichever the pinned wgpu version offers) so WebGPU is used when `navigator.gpu` yields an adapter and GL otherwise. `force_webgl2 = true` uses `Backends::GL` only. The resolved name comes from `adapter.get_info().backend`.

**Sharing.** WebGPU: one `Device`/`Queue` for both canvases, one surface per canvas. WebGL2: wgpu's GL backend ties the adapter to a canvas surface; try to serve both canvases from one adapter/device. If that is impossible, prove the plan's fallback instead: render into one `OffscreenCanvas` with wgpu and copy each frame to the two visible canvases via `transferToImageBitmap()` + an `ImageBitmapRenderingContext` (`'bitmaprenderer'`). Record which worked.

**Sizes.** Measure gzipped (level 9, after wasm-opt as in WART-4) `gpu.wasm` for three builds: (1) as built by `pnpm build:wasm` (WebGPU + WebGL2), (2) wgpu feature `webgpu` only, (3) wgpu feature `webgl` only. Also run `twiggy top -n 20` on build (1) and paste the output. Builds (2)/(3) can be done by temporarily changing features; only (1) is committed.

**docs/spikes/wgpu.md** records: wgpu version; the three sizes (raw and gzip) next to `canvas.wasm`; twiggy top 20; how backend selection works and any caveats (e.g. adapter request failing vs `navigator.gpu` missing); the sharing result on both backends; Chrome version and OS used; Firefox and Safari observations if tried (optional); a screenshot of both modes.

**Round 1 additions**
- WebGL2 sharing: first try one adapter/device for both canvases; if that fails, the OffscreenCanvas + `transferToImageBitmap` route. The doc records which route worked. If neither works, the criterion cannot be met: leave the ticket blocked with a note (D12).
- `twiggy`: install with `cargo install twiggy --locked`, and run `twiggy top -n 20` on the **unstripped** wasm-bindgen output (before wasm-opt, so names are kept). All sizes reported are of the wasm-opt'd file.
- `spike:wgpu` runs Playwright **headed** against installed Chrome (`channel: 'chrome'`), at device scale factor 1 only, and reads the centre pixel of the element screenshot whatever its scale. Record the Chrome version and any launch flags in the doc. No headless or CI requirement for this spike.
- `spikes/wgpu/check.mjs` starts the Vite dev server itself on a free port and shuts it down afterwards. It does not build; if `packages/gpu/wasm/gpu.js` is missing it exits non-zero with `run pnpm build:wasm first`.

## API
None public. Spike exports are temporary and must stay prefixed `spike_` (WART-24 removes them).

## Acceptance criteria
- [ ] `pnpm --filter wasmchart-spike-wgpu dev` serves the page; in desktop Chrome (latest stable) without query parameters `#status` shows `backend: webgpu`, and with `?backend=webgl2` shows `backend: webgl2`.
- [ ] `pnpm spike:wgpu` exits 0: for each mode it takes Playwright element screenshots of both canvases and the centre pixel is within ±2 per channel of rgb(255,0,0) and rgb(0,0,255) respectively. (Run headed or with the Chrome flags that give a GPU adapter on the machine; record the command used.)
- [ ] In both modes both canvases are cleared using one device (`spike_gpu_device_count()` returns 1 after both clears; `#status` line 2 is `devices: 1`).
- [ ] `docs/spikes/wgpu.md` contains every item listed above.
- [ ] `pnpm build` still passes and `canvas.wasm` is byte-for-byte the same size as before this ticket (raw bytes from `reports/wasm-sizes.json`, before and after both in the PR); the `wgpu` dependency is only under the gpu feature.
- [ ] `scripts/check-core-deps.sh` still passes.

## Testing
Playwright script against the Vite dev server, Chromium only. Manual visual check in Chrome. Firefox/Safari optional and noted.

## Definition of done
- [ ] Acceptance criteria met.
- [ ] The owner is sent the sizes table (comment on the Linear issue linking `docs/spikes/wgpu.md`) and asked to set the GPU size limit and whether wgpu stays (D11). The ticket is done when the spike doc is merged; the owner's answer is recorded by them in `docs/decisions.md` D11, which unblocks WART-24.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: GPU library? → A: wgpu, pending the size result; GPU tickets assume wgpu stays. (repo: docs/decisions.md D11)
- Q: Is WebGPU required? → A: No; used where present, WebGL2 otherwise. (repo: docs/decisions.md D5)
- Q: Size limit for gpu.wasm? → A: Not set; this spike measures it and the owner sets it. (repo: docs/decisions.md D11)
- Q: Who connects the gpu package's `createChart` to this clear, and how is WebGL2 forced publicly? → A: WART-9, via `init({ gpu: { backend } })`; not this spike. (repo: docs/decisions.md A4)
- Q: GPU compute or worker rendering? → A: Not in the MVP. (repo: docs/decisions.md D14)
- Q: May the build use `--cfg=web_sys_unstable_apis`? → A: Yes, on the gpu build only. (author)
- Q: May the toolchain or wasm-bindgen pin be bumped for wgpu? → A: No; the `canvas.wasm` byte-equality criterion wins. Use the newest wgpu that builds with the current pins; if none does, the ticket is blocked (D12). (author; repo: docs/decisions.md D12)
- Q: How is the WebGL2 sharing route decided? → A: One device first, else OffscreenCanvas + `transferToImageBitmap`; the doc records which; neither → blocked (D12). (author)
- Q: How is "one device" observed? → A: `spike_gpu_device_count() -> u32`. (author)
- Q: Headless or headed, which Chrome, CI? → A: Headed installed Chrome via `channel: 'chrome'`; version and flags recorded; no headless/CI requirement. (author)
- Q: How to run twiggy and which file do sizes come from? → A: `cargo install twiggy --locked`, on the unstripped build; sizes from the wasm-opt'd file. (author)
- Q: Does `pnpm spike:wgpu` build or serve anything itself? → A: `check.mjs` starts Vite itself (spawned, free port) and stops it afterwards; it does not build, and fails with `run pnpm build:wasm first` if `packages/gpu/wasm/gpu.js` is missing. (junior default)
- Q: Spike-local dependencies? → A: Pinned in `spikes/wgpu/package.json`; install steps in the doc. (author; repo: docs/decisions.md C4)
- Q: What does the page do on error? → A: Rejects and shows `error: <msg>` in `#status`. (author)
- Q: What does "canvas.wasm unchanged" mean? → A: Exact byte equality; both numbers in the PR. (author)
- Q: Which device scale factors? → A: 1× only; read the centre pixel whatever the screenshot scale. (author)
- Q: Does the ticket wait for the owner's D11 answer? → A: No; it closes when the spike doc merges. (author; repo: docs/decisions.md D11)
- Q: Round 1 assumptions? → A: Correct as stated. (author)
- Q: `#status` format and device-count assertion? → A: `backend: <name>` / `devices: <n>` lines; assert 1 in both modes. (junior default)
- Q: Where do the screenshots go? → A: `docs/spikes/wgpu-webgpu.png`, `docs/spikes/wgpu-webgl2.png`, committed. (junior default)
- Q: Does the OffscreenCanvas route change `spike_gpu_clear`? → A: No; extra `spike_` helpers allowed. (junior default)
- Q: Round 2 assumptions (spike exports counted in the committed sizes; no local WebGPU adapter = unmet criterion, D12; wgpu only behind render's `wgpu` feature; comparison via `reports/wasm-sizes.json`)? → A: Correct. (author)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What if CI (WART-10) has not merged yet? → A: Then there are no required checks; squash-merge once the acceptance criteria pass locally and say so in the PR. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "GPU rendering" section (shared device, offscreen WebGL2 context + `transferToImageBitmap`, ~16 live WebGL context cap).
- Known risk from `docs/mvp-breakdown.md`: wgpu size (naga on WebGL2), runtime selection, one device for many canvases.

## Grooming log

### Round 1
- B1 web_sys_unstable_apis cfg and version bumps → allowed, gpu build only, noted (C4). (author)
- B2 WebGL2 sharing route → try one device, else offscreen route; record; neither → D12. (author)
- B3 device count → `spike_gpu_device_count() -> u32`. (author)
- B4 browser mode → headed installed Chrome (`channel: 'chrome'`), recorded; no CI. (author)
- B5 twiggy and size source → unstripped build, `cargo install twiggy --locked`; sizes from wasm-opt output. (author)
- C1 → `check.mjs` spawns Vite, doesn't build, fails if the glue is missing. (junior default)
- C2 spike devDeps → pinned locally; install steps in doc. (author)
- C3 error display → reject, `error: <msg>`. (author)
- C4 canvas.wasm unchanged → exact bytes, both numbers in PR. (author)
- C5 scale factor → 1× only. (author)
- Assumptions → confirmed, incl. closing on merge without waiting for D11. (author)

### Round 2
- B1/B2 pin bumps vs byte equality → byte equality wins; no toolchain or wasm-bindgen bump; newest compatible wgpu, else blocked (D12). (author)
- C1 status format/device count → two lines; 1 in both modes. (junior default)
- C2 screenshots → committed under `docs/spikes/`. (junior default)
- C3 offscreen route signature → unchanged; extra spike_ helpers ok. (junior default)
- Assumptions → confirmed. (author)

### Round 3

READY. No questions; assumptions consistent with the ticket.
