//! Chart spec types and validation.
//!
//! This module owns every spec type, its name and its field-level error strings (X2). JSON keys
//! are camelCase and enum values kebab-case. Parsing goes through [`parse_value`]: top-level
//! unknown keys, then typed deserialisation with paths, then [`Validate`].

mod common;
mod histogram;
mod line;
mod validate;

#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

pub use common::{AxisSpec, CommonSpec, DataSlot, Normalize, ScaleKind, ThemeName};
pub use histogram::{BinMethod, BinsSpec, HistogramSpec, validate_bins};
pub use line::{CurveKind, LineSpec, SeriesSpec};
pub use validate::{Validate, parse_value};

/// A chart spec: a line chart or a histogram, told apart by `type`.
// Used for the generated TypeScript types and native tests; the browser dispatches on `type`
// itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ChartSpec {
    /// A line chart.
    Line(LineSpec),
    /// A histogram.
    Histogram(HistogramSpec),
}

/// Alias used by the wasm crate's type-emission export, so the word `ChartSpec` stays out of
/// wasm `.rs` files.
pub type AllSpecs = ChartSpec;
