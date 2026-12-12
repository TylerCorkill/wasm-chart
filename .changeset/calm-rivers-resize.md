---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Charts follow their container: a shared `ResizeObserver` re-lays the chart out (no data work) when the container's content box changes, and a `devicePixelRatio` change redraws it sharp. New `chart.resize()` re-measures and redraws synchronously. The backing store is capped at 8192 device px per side by lowering the pixel ratio, with warning W090. The container needs a definite size and no padding.
