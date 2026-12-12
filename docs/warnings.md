# Warnings

Every warning prints as `[wasmchart Wnnn] path: message` (or `[wasmchart Wnnn] message` when it
has no path) through `console.warn`, once per chart (D22, X1). Codes are reserved per ticket;
Rust-emitted codes are constants in `crates/wasmchart-core/src/warnings.rs`.

| Code | Message | When | Added by |
| --- | --- | --- | --- |
| W000 | test warning | Dummy chart with warn: true (tests only) | WART-28 |
| W010 | <k> values ≤ 0 on a log axis drawn as gaps | a line point is ≤ 0 on a log axis | WART-29 |
| W020 | `<k> non-finite values dropped` | A histogram's `values` hold NaN, Infinity or null | WART-33 |
| W021 | `<k> values outside the thresholds dropped` | Histogram values lie outside the first and last `bins.thresholds` | WART-33 |
| W022 | `<n> bins requested, clamped to 1000` | `bins.count`, a rule or `bins.width` asks for more than 1000 bins | WART-33 |
| W040 | `init({ gpu }) is ignored by @wasmchart/canvas` | `@wasmchart/canvas`'s `init` gets any `gpu` value, even `{}`; printed once per page (JS only) | WART-39 |
| W041 | `init({ gpu }) must be called before the first chart` | `@wasmchart/gpu`'s `init({ gpu })` runs after the first chart acquired its device; the value is ignored, once per page (JS only) | WART-39 |
| W050 | `GPU lost and could not be recovered` | GPU device or context lost and 3 recovery attempts failed (once per page) | WART-40 |
| W060 | `<name> is already defined (is another wasmchart package loaded?). Use defineElement("other-name") to register under another tag.` | `defineElement()` finds the tag name already defined by the other wasmchart package or by another library; printed once per name (JS only). The `/element` and `/auto` entries call it at import, so `init({ warnings: false })` cannot silence it there: call `defineElement("other-name")` yourself instead | WART-42 |
| W090 | `chart is <w>×<h> CSS px; device pixel ratio lowered from <dpr> to <eff> to stay under 8192 px per side` | A chart's container is so large that its backing store would exceed 8192 device px on a side; printed once per chart and size (JS only) | WART-37 |
