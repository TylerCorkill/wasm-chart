# wasmchart playground

Run `pnpm build` first (the page uses the packages' built `dist/`), then `pnpm --filter wasmchart-playground dev` and open http://localhost:5173/.

- **Renderer**: Canvas2D (`@wasmchart/canvas`), GPU (`@wasmchart/gpu`, WebGPU with WebGL2 fallback) or GPU forced to WebGL2. Canvas ↔ GPU switches without a reload; the forced-WebGL2 option reloads, because the GPU backend is chosen once per page. The choice is kept in `?renderer=`.
- **Spec**: JSON passed to `createChart`; the chart re-renders 300 ms after you stop typing. Parse errors show below it and keep the last chart.
- **Status**: the package and the backend that drew the chart.
- **Fixture route**: `?fixture=<name>&renderer=canvas` draws `tests/fixtures/<name>.scene.json` (for example `?fixture=empty-axes`) on a 640×400 CSS px canvas at the page's device pixel ratio, through the Canvas2D renderer. It is for manual viewing and needs `pnpm build:wasm:test` first. It replaces the chart area and calls neither `init` nor `createChart`. Only `renderer=canvas` renders (a missing or unknown `renderer` counts as `canvas`); `gpu` and `gpu-webgl2` show a message instead. To change the renderer, edit the URL.
- Hidden `?gpuBackend=auto|webgpu|webgl2` overrides the GPU backend (used by tests).
