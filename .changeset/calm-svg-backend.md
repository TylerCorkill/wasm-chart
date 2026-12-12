---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

`chart.toSVG()` returns the chart as an SVG string, `chart.backend` says what draws it (`'canvas2d'`, `'webgpu'` or `'webgl2'`, `null` until known), and `isSupported()` tells whether this browser can draw charts at all. `init()` now takes `warnings: false` to silence the SDK's warnings and `gpu: { backend }`, which both packages accept: `@wasmchart/canvas` ignores it with warning W040, `@wasmchart/gpu` rejects a forced `'webgpu'` when the browser has no adapter and ignores a `gpu` option that comes after the first chart with warning W041. Both packages now have an API report under `etc/`.
