---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Histogram binning: bins by count, width, thresholds or a rule (Sturges, Scott, Freedman-Diaconis), matching `numpy.histogram`, with warnings for dropped non-finite values, values outside thresholds and clamped bin counts. Thresholds are limited to 1,001 values.
