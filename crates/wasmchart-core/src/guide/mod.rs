//! Axes, gridlines and the chart title as marks (pipeline stage 7, shared part).
//!
//! Every chart draws the same guides, so they are generated once from the scales and the
//! [`Layout`](crate::layout::Layout). Mark order in a full chart: grid, legend, chart marks,
//! axis lines and ticks, text.

mod axis;
#[doc(hidden)]
pub mod fixture;
mod grid;
mod legend;
mod style;
mod title;

pub use axis::{AxisMarks, axis_marks, axis_ticks};
pub use grid::grid_marks;
pub use legend::legend_marks;
pub use style::GuideStyle;
pub use title::title_marks;

use crate::layout::Layout;

/// Which gridlines to draw.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GridOptions {
    /// Vertical gridlines, one per x tick.
    pub x: bool,
    /// Horizontal gridlines, one per y tick.
    pub y: bool,
}

impl Default for GridOptions {
    /// Horizontal gridlines on, vertical off (P5).
    fn default() -> Self {
        GridOptions { x: false, y: true }
    }
}

/// How many ticks fit an axis of `axis_len_px` at `min_spacing` px apart:
/// `max(2, floor(len / spacing))`. A non-finite or negative length, or a NaN, zero or
/// negative spacing, gives 2.
pub fn tick_count(axis_len_px: f32, min_spacing: f32) -> usize {
    if !axis_len_px.is_finite() || axis_len_px < 0.0 || min_spacing.is_nan() || min_spacing <= 0.0 {
        return 2;
    }
    ((axis_len_px / min_spacing).floor() as usize).max(2)
}

/// Rounds to 0.01 px, like layout.
pub(crate) fn r2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

/// A zero-sized plot rect means layout gave up, so there is nothing to guide.
pub(crate) fn is_degenerate(layout: &Layout) -> bool {
    !(layout.plot.w >= 1.0 && layout.plot.h >= 1.0)
}

#[cfg(test)]
mod tests;
