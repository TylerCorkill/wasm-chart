# Line chart performance budgets (WART-32)

Plan "Quality budgets": first draw of a 10k-point line under 16 ms in both packages, redraw of a
1M-point line under 16 ms on WebGPU and WebGL2. D17: the budget is met when every Chrome median
below is under 16 ms on a Mac, at DPR 1 and DPR 2. Firefox and Safari are recorded, not required.
Limits and CI baselines are WART-52's (`budgets.json`); this file holds the Mac numbers.

Reproduce: `pnpm build:wasm:test && pnpm install && node scripts/perf.mjs --mac` (see the header
of `scripts/perf.mjs` for the one-time Safari and driver setup). The script rewrites only the table
below. CI runs `node scripts/perf.mjs --ci`, which writes `.budgets/measurements.json` as a
regression guard on a software GPU.

**What is measured.** One 800x400 CSS px canvas, one series, x = 0..n-1, y = random walk (seed 42),
linear curve. The canvas backing store is 800*dpr x 400*dpr whatever the display. The page calls
the `fixture_bench_line_*` exports of the `fixtures` test wasm (release profile and wasm-opt) and
reads `performance.now()` inside the wasm. First draw = ingest, build, render and the wait for the
GPU to finish (WebGPU: `onSubmittedWorkDone`; WebGL2: `finish()`), on a fresh canvas and renderer
(wasm load and GPU device creation are once per page and not timed, D9). Redraw = one more render of
the cached scene plus the same wait. 3 warm-up runs, then 20 timed; the median is reported.

<!-- perf:table:start -->

Machine: MacBookPro18,2 (Apple M1 Max, 64 GB), macOS 27.2.1, run on 2026-12-12.

Browsers: Chrome 159.0.8154.58, Firefox (not run), Safari (not run).

Budget: every Chrome median < 16 ms (D17). Firefox and Safari are recorded, not required.

| Browser | Case | Renderer | DPR | Median ms | p90 ms | Min ms | Max ms | Chrome budget |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Chrome | first draw, 10k points | canvas2d | 1 | 0.80 | 1.00 | 0.70 | 1.20 | met |
| Chrome | first draw, 10k points | gpu webgpu | 1 | 4.10 | 4.20 | 3.60 | 4.30 | met |
| Chrome | first draw, 10k points | gpu webgl2 | 1 | 4.65 | 5.30 | 4.30 | 5.30 | met |
| Chrome | redraw, 1M points | gpu webgpu | 1 | 8.30 | 8.90 | 8.00 | 9.60 | met |
| Chrome | redraw, 1M points | gpu webgl2 | 1 | 11.65 | 12.10 | 9.20 | 12.20 | met |
| Chrome | first draw, 10k points | canvas2d | 2 | 0.70 | 0.80 | 0.60 | 3.20 | met |
| Chrome | first draw, 10k points | gpu webgpu | 2 | 4.30 | 4.40 | 4.10 | 4.70 | met |
| Chrome | first draw, 10k points | gpu webgl2 | 2 | 5.00 | 5.30 | 4.60 | 5.50 | met |
| Chrome | redraw, 1M points | gpu webgpu | 2 | 11.20 | 11.50 | 10.80 | 21.90 | met |
| Chrome | redraw, 1M points | gpu webgl2 | 2 | 12.60 | 13.00 | 9.60 | 13.30 | met |
| Firefox | first draw, 10k points | canvas2d | 1 | not run | | | | |
| Firefox | first draw, 10k points | gpu webgpu | 1 | not run | | | | |
| Firefox | first draw, 10k points | gpu webgl2 | 1 | not run | | | | |
| Firefox | redraw, 1M points | gpu webgpu | 1 | not run | | | | |
| Firefox | redraw, 1M points | gpu webgl2 | 1 | not run | | | | |
| Firefox | first draw, 10k points | canvas2d | 2 | not run | | | | |
| Firefox | first draw, 10k points | gpu webgpu | 2 | not run | | | | |
| Firefox | first draw, 10k points | gpu webgl2 | 2 | not run | | | | |
| Firefox | redraw, 1M points | gpu webgpu | 2 | not run | | | | |
| Firefox | redraw, 1M points | gpu webgl2 | 2 | not run | | | | |
| Safari | first draw, 10k points | canvas2d | 1 | not run | | | | |
| Safari | first draw, 10k points | gpu webgpu | 1 | not run | | | | |
| Safari | first draw, 10k points | gpu webgl2 | 1 | not run | | | | |
| Safari | redraw, 1M points | gpu webgpu | 1 | not run | | | | |
| Safari | redraw, 1M points | gpu webgl2 | 1 | not run | | | | |
| Safari | first draw, 10k points | canvas2d | 2 | not run | | | | |
| Safari | first draw, 10k points | gpu webgpu | 2 | not run | | | | |
| Safari | first draw, 10k points | gpu webgl2 | 2 | not run | | | | |
| Safari | redraw, 1M points | gpu webgpu | 2 | not run | | | | |
| Safari | redraw, 1M points | gpu webgl2 | 2 | not run | | | | |

<!-- perf:table:end -->

## Status: budget met in Chrome

Every Chrome row is under 16 ms at both DPRs. The slowest is the WebGL2 1M redraw at 12.6 ms (DPR 2);
WebGPU at DPR 2 is 11.2 ms. The first attempt (before the opaque-stroke change below) missed by up
to 1.1 ms (15.3 to 17.1 ms). Three further full runs gave 7.8 to 8.5 ms (WebGPU DPR 1), 9.0 to
11.2 ms (WebGPU DPR 2) and 11.6 to 12.4 ms (WebGL2, both DPRs).
Firefox and Safari did not run on this Mac: geckodriver could not start Firefox ("Failed to read
marionette port") and Safari's "Allow remote automation" is off. The owner re-runs `--mac` (D17).

## What was optimised

Before any change the 1M redraw took about 243 ms (WebGPU) and 220 ms (WebGL2, by the `finish()` the
ticket asked for, which turned out not to wait: see below).

- **Redraw of an unchanged scene keeps its instance buffers** (`GpuRenderer`): the renderer
  compares the scene with the last uploaded one (and the dpr) and, when equal, skips batching and
  the upload. 243 ms became about 23 ms; the rest was GPU time.
- **WebGL2 completion wait**: `gl.finish()` returns at once in Chrome (10 queued 1M-point frames
  "finished" in 0.0 ms), so it reported 0.9 ms. `wait_idle` now also inserts a fence and polls it
  between tasks, which gave the true ~47 ms per frame at that point.
- **Round joins as a triangle strip** with `sides` chosen from the stroke width and DPR (at most
  24, as before; 10 for a 2 px line at DPR 1, 15 at DPR 2; discs wider than 4 device px unchanged)
  instead of a 24-triangle list (72 vertices). Within 0.05 device px of the old polygon.
- **Opaque solid strokes do not blend** (`Draw::opaque`, `Pipelines::get`): a draw whose instances
  all have alpha 1 uses pipelines with blending off. With `a = 1` the premultiplied blend is a copy,
  so the pixels are identical (conformance snapshots and tolerances unchanged), but the GPU no
  longer reads the target back for each of the 2M overlapping primitives. 1M redraw: WebGPU 15.3 to
  16.6 ms became 8.3 to 11.2 ms, WebGL2 16.2 to 17.1 ms became 11.7 to 12.6 ms. Translucent strokes
  and dashed strokes still blend.
- **Solid-stroke shader variants** (`vs_solid`/`fs_solid`): no dash table, no `discard`, colour
  passed between the stages as one word.

Profile of the 1M redraw on WebGPU before the opaque-stroke change (GPU time per frame, 10 frames
queued, M1 Max): segments alone 5 ms, joins alone 9 ms, both about 12.5 ms. Cutting the join polygon
from 10 to 8 sides changed nothing measurable, so the cost was not vertex count but per-fragment
work on 2M tiny overlapping primitives (the walk is far denser than the pixel grid); blending
(a read-modify-write of every covered sample) was the bulk of it. Skipping joins of sub-pixel
segments or simplifying the polyline would also have helped but change what is drawn, so neither
was done (no downsampling).
