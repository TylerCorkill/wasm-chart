---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Test-only hook: `createChart` registers each chart in a page-provided, symbol-keyed array so the browser tests can record which backend drew it. It does nothing unless a test sets that array; no public API changes.
