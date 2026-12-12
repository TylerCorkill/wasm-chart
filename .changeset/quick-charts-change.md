---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

A chart can now be changed and removed. `chart.update(partial)` deep-merges options into the live chart and redoes only the work the change needs (a new title redoes the layout, a new scale the scales, a new data object reads the data again); `chart.setData(seriesId, columns)` replaces one series' data (`'data'` for a histogram); `chart.destroy()` removes the canvas and releases the chart's wasm and GPU memory. Redraws are coalesced to one per animation frame. Changing `type` in `update` builds the new chart on a new `<canvas>`. Both `.wasm` files gain the handle methods `apply_spec`, `replace_dataset` and `to_svg`.
