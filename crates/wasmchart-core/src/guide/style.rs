//! Style values for axes, gridlines and titles. All lengths are CSS px.

use crate::scene::{Cap, Color, Font, Join, Stroke};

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
    /// The light-preset token values (WART-20 asserts `Theme::light().guide_style()` equals
    /// this). Public for examples and tests; not part of the supported API.
    #[doc(hidden)]
    pub fn test_fixture() -> GuideStyle {
        let font = |size: f32, weight: u16| Font {
            family: "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif".to_string(),
            size,
            weight,
            italic: false,
        };
        let stroke = |color: Color| Stroke {
            color,
            width: 1.0,
            dash: None,
            join: Join::Miter,
            cap: Cap::Butt,
            snap: true,
        };
        let ink = Color::rgb(0x1f, 0x23, 0x28);
        GuideStyle {
            axis: stroke(Color::rgb(0x8c, 0x95, 0x9f)),
            tick: stroke(Color::rgb(0x8c, 0x95, 0x9f)),
            grid: stroke(Color::rgb(0xe6, 0xe8, 0xeb)),
            tick_length: 4.0,
            tick_padding: 4.0,
            tick_label_font: font(12.0, 400),
            tick_label_color: Color::rgb(0x59, 0x63, 0x6e),
            min_label_gap: 8.0,
            axis_title_font: font(12.0, 500),
            axis_title_color: ink,
            title_font: font(14.0, 600),
            title_color: ink,
            min_tick_spacing_x: 80.0,
            min_tick_spacing_y: 40.0,
        }
    }
}
