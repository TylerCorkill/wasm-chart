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
    /// The light-preset values, `Theme::light().layout_style()`. Public for examples and
    /// tests; not part of the supported API.
    #[doc(hidden)]
    pub fn test_fixture() -> LayoutStyle {
        crate::theme::Theme::light().layout_style()
    }
}
