# Spike: wgpu with WebGPU and WebGL2 chosen at runtime (WART-7)

**Result: positive.** One `gpu.wasm` build picks WebGPU or WebGL2 at runtime, and two canvases are cleared through a single wgpu `Device` on both backends. On WebGL2 that works only through one OffscreenCanvas plus `transferToImageBitmap`. Pointing two canvases at one GL device directly does not work. The cost is size: wgpu takes `gpu.wasm` from 6.5 KB to **629 KB gzip**, and the WebGL2 path (naga + wgpu-core + the GLES HAL) is almost all of it.

## Versions and environment

- wgpu `=31.0.0` (render crate feature `wgpu`, wgpu features `webgpu` + `webgl`, `default-features = false`). 31.0.1 (2026-12-05) was skipped under C4 because it was less than 7 days old. Transitive `wgpu-core`, `wgpu-hal`, `wgpu-types`, `naga` and the other wgpu crates are locked at 31.0.0 for the same reason.
- rustc 1.100.1, wasm-bindgen 0.2.130 (unchanged pins), binaryen 132 (`wasm-opt -Os`).
- No `--cfg=web_sys_unstable_apis` is needed: wgpu 31 builds for WebGPU on wasm32 without it, so the gpu build uses no extra `RUSTFLAGS` and `scripts/build-wasm.mjs` is unchanged.
- Machine: MacBook Pro (MacBookPro18,2), Apple M1 Max, 64 GB, macOS 27.2.1 (26B131).
- Browser: Google Chrome 159.0.8154.58 (installed stable), headed through Playwright `channel: 'chrome'`, device scale factor 1, no extra launch flags.

## Sizes

Gzip level 9, after `wasm-opt -Os` as in WART-4.

| build | raw bytes | gzip bytes |
|---|---:|---:|
| `canvas.wasm` (for comparison, unchanged by this ticket) | 14,250 | 6,490 |
| `gpu.wasm` before this ticket (placeholder `version()` only) | 14,247 | 6,487 |
| (1) `gpu.wasm` as built by `pnpm build:wasm`: WebGPU + WebGL2 | 1,630,470 | 629,487 |
| (2) wgpu feature `webgpu` only | 119,170 | 52,002 |
| (3) wgpu feature `webgl` only | 1,581,776 | 607,565 |

The spike exports are included in all three. (2) and (3) were built by temporarily changing the wgpu features; only (1) is committed. The WebGPU path is ~52 KB gzip because the browser does validation and shader translation. The WebGL2 path ships wgpu-core, the GLES HAL and naga (WGSL → GLSL), which adds ~555 KB gzip.

### `twiggy top -n 20` on build (1), unstripped wasm-bindgen output (before wasm-opt)

```
 Shallow Bytes │ Shallow % │ Item
───────────────┼───────────┼──────────────────────────────────────────────────────────────
       1064347 ┊    37.61% ┊ "function names" subsection
        224610 ┊     7.94% ┊ data segment ".rodata"
         38195 ┊     1.35% ┊ <wgpu_core::command::CommandEncoder>::encode_commands
         31855 ┊     1.13% ┊ wgpu_core::command::render::encode_render_pass
         24809 ┊     0.88% ┊ <naga::valid::Validator>::validate_impl
         23130 ┊     0.82% ┊ <naga::back::glsl::writer::Writer<&mut String>>::write_expr
         22507 ┊     0.80% ┊ <naga::valid::Validator>::validate_block_impl
         19135 ┊     0.68% ┊ <wgpu_core::device::queue::Queue>::submit_inner
         14999 ┊     0.53% ┊ <naga::valid::Validator>::validate_expression
         13721 ┊     0.48% ┊ <naga::back::glsl::writer::Writer<&mut String>>::write_stmt
         13507 ┊     0.48% ┊ wgpu_core::command::ray_tracing::build_acceleration_structures
         12612 ┊     0.45% ┊ <naga::proc::constant_evaluator::ConstantEvaluator>::math
         10795 ┊     0.38% ┊ <wgpu_hal::gles::Device>::create_pipeline
         10532 ┊     0.37% ┊ <wgpu_hal::gles::Adapter>::expose
          9726 ┊     0.34% ┊ <wgpu_hal::gles::Queue>::process
          9616 ┊     0.34% ┊ naga::compact::compact
          8663 ┊     0.31% ┊ <naga::proc::typifier::ResolveContext>::resolve::<…process_expression::{closure#10}>
          8663 ┊     0.31% ┊ <naga::proc::typifier::ResolveContext>::resolve::<…process_const_expression::{closure#0}>
          7395 ┊     0.26% ┊ naga::proc::constant_evaluator::component_wise_scalar::<3usize, 1usize>
          6560 ┊     0.23% ┊ <naga::valid::Validator>::validate_function
       1254688 ┊    44.33% ┊ ... and 6208 more.
       2830065 ┊   100.00% ┊ Σ [6228 Total Rows]
```

(Crate hashes removed for width.) The "function names" subsection is debug naming that `wasm-opt` strips. Of the real code, naga and wgpu-core dominate. Ray-tracing command encoding is linked in although charts never use it.

## How backend selection works

`spike_gpu_init(force_webgl2)` (`crates/wasmchart-wasm/src/spike_gpu.rs`):

1. `webgpu = !force_webgl2 && wgpu::util::is_browser_webgpu_supported().await`. That helper checks `navigator.gpu` **and** that `requestAdapter()` returns non-null, so a browser that has `navigator.gpu` but no adapter (blocklisted GPU, headless without flags) correctly falls back to WebGL2.
2. The instance is created with exactly one backend: `Backends::BROWSER_WEBGPU` or `Backends::GL`. I used this instead of `new_instance_with_webgpu_detection` with both backends set because the GL adapter must be requested with a `compatible_surface` (see sharing below), so the code needs to know the backend before requesting the adapter.
3. The resolved name comes from `adapter.get_info().backend` (`BrowserWebGpu` → `"webgpu"`, `Gl` → `"webgl2"`).

Caveats:
- WebGPU detection is async (it requests an adapter), so backend choice cannot be synchronous. That is fine for `init()` and `createChart`, which are async.
- A forced `webgpu` where `is_browser_webgpu_supported()` is false must be an error (A4, WART-9). The spike only has auto and force-WebGL2.
- `required_limits` must be `Limits::downlevel_webgl2_defaults()` (clamped to the adapter's resolution limits), or `request_device` fails on the GL adapter.

## Sharing one device across canvases

| backend | route that worked | devices after two clears |
|---|---|---:|
| WebGPU | one `Device`/`Queue`, one `Surface` per canvas (`SurfaceTarget::Canvas`) | 1 |
| WebGL2 | one `OffscreenCanvas` holds the only WebGL2 context and surface. For each visible canvas: resize the offscreen canvas, configure, clear, present, then `transferToImageBitmap()` → the visible canvas's `'bitmaprenderer'` context (`transferFromImageBitmap`) | 1 |

**Direct sharing on WebGL2 fails.** wgpu's GL backend binds the adapter to the WebGL context of the surface it was requested with. A surface created on a second canvas gets its own WebGL context, and `adapter.is_surface_supported(&surface)` returns `false` for it (`spike_gpu_try_direct_gl`, shown as `direct-gl-sharing: false` on the page). So the plan's fallback, the OffscreenCanvas + `transferToImageBitmap` route, is the one to use (WART-9, WART-26). A side benefit is that the page uses one WebGL context however many charts it has, which avoids the ~16 live-context cap.

Visible canvases on the WebGL2 route use a `bitmaprenderer` context, so they cannot also get a `2d` or `webgl2` context. Pixel checks use element screenshots.

## Check run

`pnpm build:wasm && pnpm spike:wgpu` (headed installed Chrome, `channel: 'chrome'`, DPR 1, no flags):

```
Chrome 159.0.8154.58

[webgpu]
backend: webgpu
devices: 1
c1 centre pixel rgba(255,0,0,255) ok
c2 centre pixel rgba(0,0,255,255) ok

[webgl2]
backend: webgl2
devices: 1
direct-gl-sharing: false
c1 centre pixel rgba(255,0,0,255) ok
c2 centre pixel rgba(0,0,255,255) ok

ok: both modes cleared both canvases through one device
```

Screenshots: [WebGPU](wgpu-webgpu.png), [WebGL2](wgpu-webgl2.png).

Firefox and Safari were not tried (optional).

## Running it

1. `pnpm install` (the spike package `spikes/wgpu` pins its own `vite` 8.4.1 and `@playwright/test` 1.65.2).
2. `pnpm build:wasm`
3. `pnpm --filter wasmchart-spike-wgpu dev` and open the page; add `?backend=webgl2` to force WebGL2.
4. `pnpm spike:wgpu` runs the automated check. It needs Google Chrome installed; Playwright uses it via `channel: 'chrome'`. If it isn't installed, run `pnpm exec playwright install chrome`.

## For the owner (D11)

The size decision: the WebGPU+WebGL2 `gpu.wasm` is **629 KB gzip** (1.63 MB raw), against 6.5 KB for `canvas.wasm` today. Almost all of it is the WebGL2 path; WebGPU alone would be 52 KB. Please set the GPU size limit and decide whether wgpu stays, in `docs/decisions.md` D11.
