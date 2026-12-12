---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Histogram: the default (Freedman-Diaconis) binning finds its quartiles by selection instead of sorting a copy of the data, cutting default binning of 1M values from about 36 ms to about 17 ms in Chrome. Bin counts and edges are unchanged.
