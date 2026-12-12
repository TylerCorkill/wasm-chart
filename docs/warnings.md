# Warnings

Every warning prints as `[wasmchart Wnnn] path: message` (or `[wasmchart Wnnn] message` when it
has no path) through `console.warn`, once per chart (D22, X1). Codes are reserved per ticket;
Rust-emitted codes are constants in `crates/wasmchart-core/src/warnings.rs`.

| Code | Message | When | Added by |
| --- | --- | --- | --- |
| W000 | test warning | Dummy chart with warn: true (tests only) | WART-28 |
| W010 | <k> values ≤ 0 on a log axis drawn as gaps | a line point is ≤ 0 on a log axis | WART-29 |
