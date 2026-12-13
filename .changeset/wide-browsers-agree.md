---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

`onFontsChanged` (and the text-width cache reset) now also works in WebKit, which fires `loading` but never `loadingdone` on `document.fonts`. `createChart` also registers each chart in a page-provided, symbol-keyed array so the browser tests can record which backend drew it; it does nothing unless a test sets that array. No public API changes.
