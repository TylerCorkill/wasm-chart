# wasmchart playground

Run `pnpm build` first (the page uses the packages' built `dist/`), then `pnpm --filter wasmchart-playground dev` and open http://localhost:5173/.

- **Renderer**: Canvas2D (`@wasmchart/canvas`), GPU (`@wasmchart/gpu`, WebGPU with WebGL2 fallback) or GPU forced to WebGL2. Canvas ↔ GPU switches without a reload; the forced-WebGL2 option reloads, because the GPU backend is chosen once per page. The choice is kept in `?renderer=`.
- **Spec**: JSON passed to `createChart`; the chart re-renders 300 ms after you stop typing. JSON parse errors show below it and keep the last chart. `createChart` only accepts registered chart types and the playground registers none until the line chart (WART-30), so for now the `ChartSpecError` text is shown there instead of a chart.
- **Status**: the package and the backend that drew the chart.
- **Fixture route**: `?fixture=<name>&renderer=canvas|gpu|gpu-webgl2` draws `tests/fixtures/<name>.scene.json` (for example `?fixture=empty-axes`) on a 640×400 CSS px canvas at the page's device pixel ratio. The scene's text marks are drawn as DOM labels (`.wc-labels`, WART-23) over the canvas, since the renderers draw no text. It is for manual viewing and needs `pnpm build:wasm:test` first. It replaces the chart area and calls neither `init` nor `createChart`. `renderer=canvas` (also the default and the fallback for an unknown value) draws through Canvas2D. `renderer=gpu` imports `gpu.test.js` and draws through the wgpu renderer on WebGPU, falling back to WebGL2; `renderer=gpu-webgl2` forces WebGL2 (hidden `?gpuBackend=` overrides it, as for the chart). The backend is chosen once per page, so to change the renderer, edit the URL and reload.
- Hidden `?gpuBackend=auto|webgpu|webgl2` overrides the GPU backend (used by tests).
