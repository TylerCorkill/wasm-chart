---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Charts are now accessible: the canvas gets `role="img"` and an `aria-label` chosen from the spec's `ariaLabel`, else its `title`, else the chart's generated name (`"Line chart"`, `"Histogram"`), and it follows `update`, `setData` and type changes.
