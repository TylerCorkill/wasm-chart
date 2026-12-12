---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Charts now report the pointer: `chart.on('hover' | 'click' | 'leave', fn)` gives the series, the original input row, the datum and every item at the pointer's x, for line charts and histograms. A default tooltip (`tooltip: false` turns it off) is styled with the `--wasmchart-tooltip-bg`, `--wasmchart-tooltip-fg` and `--wasmchart-tooltip-border` custom properties or your own CSS on `.wasmchart-tooltip`. The wasm gains `hit_test`, `format_x` and `format_y`.
