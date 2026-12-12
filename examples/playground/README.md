# wasmchart playground

Run `pnpm build` first (the page uses the packages' built `dist/`), then `pnpm --filter wasmchart-playground dev` and open http://localhost:5173/.

- **Renderer**: Canvas2D (`@wasmchart/canvas`), GPU (`@wasmchart/gpu`, WebGPU with WebGL2 fallback) or GPU forced to WebGL2. Canvas ↔ GPU switches without a reload; the forced-WebGL2 option reloads, because the GPU backend is chosen once per page. The choice is kept in `?renderer=`.
- **Spec**: JSON passed to `createChart`; the chart re-renders 300 ms after you stop typing. Parse errors show below it and keep the last chart.
- **Status**: the package and the backend that drew the chart.
- Hidden `?gpuBackend=auto|webgpu|webgl2` overrides the GPU backend (used by tests).
