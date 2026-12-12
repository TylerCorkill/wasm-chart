---
id: WART-11
title: Add DataSet and column types with native ingest (Rust)
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-11
depends-on: [WART-2, WART-3]
---

## Why
Every chart reads its data through stage 3 of the pipeline (Ingest). The core needs one columnar `DataSet` type (numbers, times, strings) with length checks that fail with a path-qualified error, so the line (WART-29) and histogram (WART-33) transforms can read data without caring how the user supplied it. This ticket is the Rust half; the TS half that converts user input and crosses the wasm boundary is WART-56. Solved when native code can build a `DataSet` from columns and gets `series[1].data.ms: length 99, expected 100` for mismatched lengths.

## Scope
**In scope**
- `crates/wasmchart-core/src/data/mod.rs`, `data/column.rs`: `DataSet`, `Column`, constructors, accessors, length and name checks.
- `crates/wasmchart-core/src/error.rs`: `SpecError { path, message }` (reused by WART-12, WART-56 and later tickets).
- Native unit tests.

**Out of scope**
- Anything in TypeScript, row-object conversion, the wasm-bindgen `DataSetBuilder` export and the `ChartSpecError` JS class (WART-56).
- Spec parsing/validation, e.g. "series[1].data has no column ms" (WART-12).
- Attaching a `DataSet` to a chart handle, `setData` (WART-28, WART-36).
- Sorting, gaps, binning (WART-29, WART-33).
- Zero-copy views into wasm memory (plan: revisit only if profiles show the copy matters).

## Behaviour
```rust
// crates/wasmchart-core/src/data/column.rs
pub enum Column {
    F64(Vec<f64>),            // numbers; null/undefined arrive as NaN
    Time(Vec<f64>),           // epoch milliseconds (UTC instant); invalid dates are NaN
    Str(Vec<Option<String>>), // null/undefined arrive as None
}
pub struct DataSet { len: usize, columns: Vec<(String, Column)> } // insertion order kept

// crates/wasmchart-core/src/error.rs
pub struct SpecError { pub path: String, pub message: String } // Display: "{path}: {message}"
```
- `Column::len()`, `Column::kind() -> ColumnKind { F64, Time, Str }`.
- `DataSet::len()`, `DataSet::names() -> impl Iterator<Item=&str>`, `DataSet::get(name) -> Option<&Column>`, `DataSet::f64(name) -> Option<&[f64]>` (the slice for both `F64` and `Time`; `None` for `Str`), `DataSet::empty() -> DataSet`.
- `DataSet::from_columns(path: &str, cols: Vec<(String, Column)>) -> Result<DataSet, SpecError>`:
  - All columns must have the length of the **first** column, else `SpecError { path: "<path>.<name>", message: "length <n>, expected <first len>" }`. Example: path `series[1].data`, column `ms` of 99 values after `t` of 100 → `series[1].data.ms: length 99, expected 100`. The first offending column in insertion order is reported.
  - Duplicate column name → `"<path>.<name>: duplicate column"`.
  - Empty column name → `"<path>: empty column name"`.
  - Zero columns or zero rows is valid (`len == 0`).
  - NaN, `+Inf`, `-Inf` are stored as is; what they mean is the transform's job (gaps in WART-29, dropped with a warning in WART-33).
- Path is used verbatim; an empty path produces `"<name>: …"` (no leading dot).
- No size limit beyond memory; a 1M-row f64 column is 8 MB.

Renderers: not applicable.

**Implementation details (round 1)**
- Check order: walk columns in insertion order; for each, check empty name, then duplicate name, then length; return the first failure. Column 0 sets the expected length, so it can fail only on its name.
- Names are used verbatim (no escaping of `.` or `[`); duplicate detection is exact and case-sensitive. Empty path + empty name gives `": empty column name"` (no special case).
- Derives: `Debug, Clone, PartialEq` on `SpecError`, `Column`, `ColumnKind`, `DataSet`; also `Eq` on `SpecError` and `ColumnKind`, `Copy` on `ColumnKind`. `impl std::error::Error for SpecError`, `pub fn new(path: impl Into<String>, message: impl Into<String>) -> Self`; fields `pub path: String`, `pub message: String`. No serde on these types (WART-56 converts errors to `{ path, message }` in the wasm crate).
- No new Cargo dependencies; `Display` written by hand.
- Add `pub mod error;` to `crates/wasmchart-core/src/lib.rs`; `data/mod.rs` declares `#[cfg(test)] mod tests;`; the `SpecError` Display test lives in `data/tests.rs` so `cargo test -p wasmchart-core` runs it.
- Public surface is exactly the listed methods; `DataSet` fields are private; `Column::len() -> usize` (counts `None` entries in `Str`). No `columns()` iterator or `Str` slice accessor; downstream tickets read through `get` and add accessors if they need them. `from_columns` moves the vectors (no copy). `DataSet::empty()` equals `from_columns("", vec![])`.

**Round 2 details**
- WART-2's `data/mod.rs` (a `//!` line only) is extended; `pub mod error;` is added to `lib.rs`.
- NaN tests use `is_nan()` / `to_bits()`, not `assert_eq!` on columns; `DataSet::empty() == DataSet::from_columns("", vec![])` is compared with `assert_eq!`.
- The length message is `length {n}, expected {first_len}` with plain decimal integers. `names()` returns insertion order; a `DataSet` with zero columns has `len() == 0`. The mismatch tests cover `Str`, `F64` and `Time` columns.
- `cargo fmt --all -- --check` and `scripts/check-core-deps.sh` (WART-2) must pass.

**Round 3 details**
- **Module paths**: `data/mod.rs` has `pub mod column;` and `pub use column::{Column, ColumnKind};`; `DataSet` is defined in `data/mod.rs`. `SpecError` is `wasmchart_core::error::SpecError` (no crate-root re-export). Both `data::Column` and `data::column::Column` work.
- `pub fn names(&self) -> impl Iterator<Item = &str> + '_` (insertion order). `Column::kind()` maps F64/Time/Str to the matching `ColumnKind`. `len()` is the first column's length (0 with no columns), set in `from_columns`. All tests, including the `SpecError` Display test, live in `data/tests.rs`.
- `get`/`f64` use exact, case-sensitive matching with a linear scan over `columns`. No new dependencies, so `check-core-deps.sh` and `cargo tree` pass trivially. Rustdoc is written but not checked by a command. The changeset is a `.changeset/*.md` file with a short description.

**Round 4 details**
- Work starts only after WART-2 and WART-3 are merged (WART-3 creates `.changeset/` with the fixed group).
- `ColumnKind` is re-exported from `data`; `Column::kind()` maps one-to-one. `DataSet::empty()` equals `from_columns("", vec![])` (compare equal). No `Default` impl, no serde.

## API
Internal Rust API in `wasmchart-core` (Rust crates stay private, D2). No TS change, no wasm export, no trimming impact.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` passes, with tests for: equal lengths OK; mismatched length error text exactly `series[1].data.ms: length 99, expected 100`; first offending column reported when two mismatch; duplicate name; empty name; empty path; zero rows; zero columns; NaN/±Inf preserved in F64 and Time; `f64()` returns `None` for Str and for missing names.
- [ ] `SpecError`'s `Display` output equals `"{path}: {message}"`.
- [ ] `cargo tree -p wasmchart-core -e normal` shows no `wasm-bindgen`, `web-sys` or `js-sys`.
- [ ] `cargo clippy -p wasmchart-core --all-targets -- -D warnings` passes (lints in `data/tests.rs` fixed too).
- [ ] `cargo fmt --all -- --check` and `scripts/check-core-deps.sh` pass.
- [ ] A changeset exists in `.changeset/` naming `@wasmchart/canvas` and `@wasmchart/gpu`, `minor`, summary "Add DataSet and column types with native ingest and SpecError to wasmchart-core."

## Testing
Native `cargo test` in `crates/wasmchart-core/src/data/tests.rs`. No browser tests (the boundary is tested in WART-56).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc on `DataSet`, `Column`, `SpecError`
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core with no web dependencies? → A: Yes. (repo: docs/decisions.md D1)
- Q: Public Rust API? → A: No; crates stay private. (repo: docs/decisions.md D2)
- Q: How is ingest split between Rust and TS? → A: WART-11 is Rust only (column types, validation, ingest, native tests); WART-56 is the TS half and the boundary. (repo: docs/decisions.md A3)
- Q: What does "expected" length mean in the error? → A: The length of the first column in insertion order. (author)
- Q: How is null represented? → A: NaN in numeric/time columns, `None` in string columns. (author)
- Q: How is the PR merged? → A: PR from the Linear branch, squash-merge on green; no waiting for the owner. (repo: docs/decisions.md D16)
- Q: How do charts receive data? → A: As `&[DataSet]`; series *i* finds its columns through its `DataSlot` index (WART-12). (repo: docs/decisions.md X2)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Order of checks within a column, error derives, dependencies, test location, empty-name message, accessor surface (round 1 C1–C6)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: `SpecError::new` signature (round 2 C1)? → A: `new(path: impl Into<String>, message: impl Into<String>) -> Self`. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu`, since the core crate changes. (repo: docs/decisions.md X12)
- Q: Public module paths (round 3 C1)? → A: `data::column` plus re-exports in `data`; `error::SpecError`. (junior default)
- Q: WART-3 dependency (round 4 B1)? → A: Added; the changeset needs `.changeset/` from WART-3. (author)
- Q: Hidden criteria and clippy targets (round 4 C1, C2)? → A: fmt, check-core-deps, `clippy --all-targets` and a changeset are listed as acceptance criteria. (author)
- Q: Changeset summary (round 4 C3)? → A: "Add DataSet and column types with native ingest and SpecError to wasmchart-core." (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- `Time` vs `F64`: a time scale (WART-14) accepts either; `Time` records that the user passed `Date`s, which picks the default x scale (P11, used by WART-29).

## Grooming log

### Round 1
- C1 check order → empty name, duplicate, length per column (junior default)
- C2 derives/Error impl/constructor → as guessed (junior default)
- C3 dependencies → none (junior default)
- C4 test location, `pub mod error` → as guessed (junior default)
- C5 messages for empty path/name → verbatim, no special case (junior default)
- C6 accessor surface → exactly the listed methods (junior default)
- Assumptions reviewed; consistent with the ticket.

### Round 2
- C1 `SpecError::new` → `impl Into<String>` (junior default)
- Assumptions made explicit (NaN tests, message format, names order, empty len, fmt/deps checks)
- Global: changeset added (X12); acceptance command is plain `cargo test -p wasmchart-core`

### Round 3
- C1 module paths → junior guess (junior default)
- Assumptions made explicit (names signature, kind mapping, len, test location, lookups)

### Round 4
- B1 → WART-3 added to depends-on (author)
- C1/C2 → criteria listed explicitly, clippy --all-targets (author)
- C3 → summary text (junior default)

### Round 5: READY
