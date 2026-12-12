---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Charts are now created from a registry: `defineChart` makes a chart type, `register()` makes it available, and `createChart` throws a `ChartSpecError` for a type that is not registered. The packages' wasm handle builds and draws the scene of the registered chart.
