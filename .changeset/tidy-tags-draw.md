---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Adds the `<wasm-chart>` custom element: `defineElement()`, the `/element` entry (defines it) and the `/auto` entry (registers every chart and defines it; also `auto.js` at the package root for a CDN script tag). Setting `el.spec` replaces the whole spec and re-runs only the earliest affected stage; `el.data` sets data by series id. The wasm is unchanged; the packages are listed because their API grew (X12).
