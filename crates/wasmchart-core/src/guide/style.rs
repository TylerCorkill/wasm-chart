//! Style values for axes, gridlines and titles. All lengths are CSS px.

use crate::scene::{Color, Font, Stroke};

/// Strokes, fonts, colours and spacing for the guide marks, filled from theme tokens (WART-20).
#[derive(Debug, Clone, PartialEq)]
pub struct GuideStyle {
    /// Axis domain line.
    pub axis: Stroke,
    /// Tick marks.
    pub tick: Stroke,
    /// Gridlines.
    pub grid: Stroke,
    /// Length of tick marks.
    pub tick_length: f32,
    /// Space between a tick mark and its label.
    pub tick_padding: f32,
    /// Tick label font.
    pub tick_label_font: Font,
    /// Tick label colour.
    pub tick_label_color: Color,
    /// Smallest allowed gap between two adjacent x tick labels.
    pub min_label_gap: f32,
    /// Axis title font.
    pub axis_title_font: Font,
    /// Axis title colour.
    pub axis_title_color: Color,
    /// Chart title font.
    pub title_font: Font,
    /// Chart title colour.
    pub title_color: Color,
    /// Wanted distance between x ticks (the tick count is `length / spacing`).
    pub min_tick_spacing_x: f32,
    /// Wanted distance between y ticks.
    pub min_tick_spacing_y: f32,
}

impl GuideStyle {
    /// The light-preset values, `Theme::light().guide_style()`. Public for examples and
    /// tests; not part of the supported API.
    #[doc(hidden)]
    pub fn test_fixture() -> GuideStyle {
        crate::theme::Theme::light().guide_style()
    }
}
