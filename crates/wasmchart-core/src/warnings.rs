//! Warning codes emitted by Rust (X1).
//!
//! Each ticket adds `pub const <MEANING>: &str = "Wnnn"` constants for the codes reserved to it
//! and a row in `docs/warnings.md`. No code lives here yet; the test-only `W000` is in
//! `charts::dummy`.

/// A line point is at or below zero on a log axis and is drawn as a gap (P12, WART-29).
pub const LOG_NON_POSITIVE: &str = "W010";
