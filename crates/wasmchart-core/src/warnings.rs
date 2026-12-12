//! Warning codes emitted by Rust (X1).
//!
//! Each ticket adds `pub const <MEANING>: &str = "Wnnn"` constants for the codes reserved to it
//! and a row in `docs/warnings.md`. No code lives here yet; the test-only `W000` is in
//! `charts::dummy`.

/// `W020`: non-finite values (NaN, +Inf, -Inf) dropped before binning (WART-33).
pub const NON_FINITE_DROPPED: &str = "W020";
/// `W021`: values outside the histogram's explicit thresholds dropped (WART-33).
pub const OUT_OF_RANGE_DROPPED: &str = "W021";
/// `W022`: a computed bin count above 1000 clamped to 1000 (WART-33).
pub const BINS_CLAMPED: &str = "W022";
