//! Text measurement. Layout (WART-18) asks a [`TextMeasure`] for the width of every label;
//! the browser implementation lives in `wasmchart-wasm` (core stays free of web deps, D1),
//! and [`FixedMetrics`] gives deterministic native widths for tests and snapshots.

mod fixed;

pub use fixed::FixedMetrics;

use crate::scene::Font;

/// Measures single-line text.
///
/// Only widths are measured. Layout treats every line as `font.size` tall (the em box),
/// matching `VAlign` in the scene.
pub trait TextMeasure {
    /// Width of `text` in CSS px. An empty string, or a font size that is not finite and
    /// greater than zero, measures 0.
    fn width(&self, text: &str, font: &Font) -> f32;
}
