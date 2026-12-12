//! Legend row wrapping.

use super::style::LayoutStyle;
use crate::scene::Rect;
use crate::text::TextMeasure;

/// Legend items positioned relative to the legend's top-left corner (unrounded).
pub(crate) struct LegendRows {
    /// One rect per entry (swatch + label).
    pub items: Vec<Rect>,
    /// Width of the widest row.
    pub widest_row: f32,
    /// Total height: rows plus the gaps between them.
    pub height: f32,
}

/// Wraps `labels` into rows no wider than `max_w`. An item is never truncated: one wider than
/// `max_w` takes a row to itself.
pub(crate) fn wrap(
    labels: &[String],
    max_w: f32,
    style: &LayoutStyle,
    measure: &dyn TextMeasure,
) -> LegendRows {
    let row_h = style.legend_font.size.max(style.legend_swatch);
    let mut items = Vec::with_capacity(labels.len());
    let (mut row, mut cursor, mut widest) = (0usize, 0.0f32, 0.0f32);
    let mut in_row = 0usize;
    for label in labels {
        let w = style.legend_swatch
            + style.legend_swatch_gap
            + measure.width(label, &style.legend_font);
        if in_row > 0 && cursor + style.legend_item_gap + w > max_w {
            widest = widest.max(cursor);
            row += 1;
            cursor = 0.0;
            in_row = 0;
        }
        if in_row > 0 {
            cursor += style.legend_item_gap;
        }
        items.push(Rect {
            x: cursor,
            y: row as f32 * (row_h + style.legend_row_gap),
            w,
            h: row_h,
        });
        cursor += w;
        in_row += 1;
    }
    widest = widest.max(cursor);
    let rows = row + 1;
    LegendRows {
        items,
        widest_row: widest,
        height: rows as f32 * row_h + (rows - 1) as f32 * style.legend_row_gap,
    }
}
