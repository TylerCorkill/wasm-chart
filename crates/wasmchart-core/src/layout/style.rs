//! Spacing and font values used by layout. All lengths are CSS px.

use crate::scene::Font;

/// Spacing and fonts for [`compute_layout`](super::compute_layout), filled from theme tokens
/// (WART-20).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutStyle {
    /// Space around the whole chart.
    pub padding: f32,
    /// Chart title font.
    pub title_font: Font,
    /// Space between the title row and the next block.
    pub title_gap: f32,
    /// Tick label font.
    pub tick_font: Font,
    /// Length of tick marks.
    pub tick_length: f32,
    /// Space between a tick mark and its label.
    pub tick_padding: f32,
    /// Axis title font.
    pub axis_title_font: Font,
    /// Space between an axis title and its axis.
    pub axis_title_gap: f32,
    /// Legend label font.
    pub legend_font: Font,
    /// Side of the square legend swatch.
    pub legend_swatch: f32,
    /// Space between swatch and label.
    pub legend_swatch_gap: f32,
    /// Horizontal space between legend items.
    pub legend_item_gap: f32,
    /// Vertical space between legend rows.
    pub legend_row_gap: f32,
    /// Space between the legend and the plot.
    pub legend_gap: f32,
}

impl LayoutStyle {
    /// The light-preset token values (WART-20 asserts `Theme::light().layout_style()` equals
    /// this). Public for examples and tests; not part of the supported API.
    #[doc(hidden)]
    pub fn test_fixture() -> LayoutStyle {
        let font = |size: f32, weight: u16| Font {
            family: "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif".to_string(),
            size,
            weight,
            italic: false,
        };
        LayoutStyle {
            padding: 16.0,
            title_font: font(14.0, 600),
            title_gap: 8.0,
            tick_font: font(12.0, 400),
            tick_length: 4.0,
            tick_padding: 4.0,
            axis_title_font: font(12.0, 500),
            axis_title_gap: 8.0,
            legend_font: font(12.0, 400),
            legend_swatch: 12.0,
            legend_swatch_gap: 4.0,
            legend_item_gap: 16.0,
            legend_row_gap: 4.0,
            legend_gap: 8.0,
        }
    }
}
