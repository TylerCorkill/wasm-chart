# WebGL2 transfer cost per chart (WART-26)

On WebGL2 all charts of a page draw into one shared `OffscreenCanvas` (one WebGL context, so the
browser's cap of about 16 live contexts is never reached). Each chart is rendered at its own size,
then `transferToImageBitmap()` on the shared canvas and `transferFromImageBitmap()` on the chart
canvas's `bitmaprenderer` context hand the frame over. This note records what that costs per chart.
It is a note, not a budget (D17, X5): no threshold, no wall-clock assertion in tests. Budgets belong
to WART-32 and WART-52.

**What is measured.** CPU time of one chart's whole `render` call: resize of the shared surface when
the chart's backing size differs from the previous chart's, instance upload, draw, submit, both
bitmap transfers. `performance.now()` around the synchronous call, with no GPU wait, so work the GPU
still has queued is not in the number.

**Setup.** `many.html?count=30&backend=webgl2` (WebGL2 forced in every browser): 30 charts of
`empty-axes.scene.json` at 640x400 CSS px, DPR 2 (1280x800 backing), headless. One untimed warm-up
frame, then 30 timed frames where each frame re-renders all 30 charts one after another: 900
samples. Reported: the median and the 95th percentile of the 900 individual per-chart times.

Reproduce: `pnpm build:wasm:test && pnpm perf:webgl2-transfer` (reuses a server already on port 4174,
else starts and stops its own; exits non-zero when a browser cannot initialise WebGL2). Rows are
pasted by hand.

**Machine and date.** MacBookPro18,2 (Apple M1 Max, 64 GB), macOS 27.2.1, 2026-12-12. Run by the
implementer; the owner re-runs it later, including real Safari.

| browser | version | backend | median ms | p95 ms |
| --- | --- | --- | ---: | ---: |
| Playwright Chromium | 159.0.8154.6 | webgl2 | 8.20 | 8.40 |
| Playwright Firefox | 159.0 | webgl2 | 3.00 | 4.00 |
| Playwright WebKit (proxy for Safari) | 27.2 | webgl2 | 1.00 | 1.00 |

Notes:

- Firefox and WebKit round `performance.now()` to 1 ms (reduced timer precision), so their medians
  and percentiles are whole milliseconds and say little below that.
- The three engines differ in how much GL work is on the calling thread, so the columns are not a
  ranking of the browsers. The WebGPU path has no transfer and reports render-only times.
