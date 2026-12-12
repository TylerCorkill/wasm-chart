//! The legend as marks.

use crate::charts::Legend;
use crate::layout::Layout;
use crate::scene::{
    Anchor, Cap, Font, HAlign, Join, Mark, PointStyle, Pt, Stroke, TextRole, VAlign,
};
use crate::theme::Theme;

/// Radius of the legend's marker dot, as on the plot (P14).
const MARKER_RADIUS: f32 = 3.0;

/// One swatch line, an optional marker dot and the label per item, at the rects layout gave
/// `layout.legend_items`. Items and rects are zipped, so an empty layout draws nothing. No hit
/// references.
pub fn legend_marks(legend: &Legend, layout: &Layout, theme: &Theme) -> Vec<Mark> {
    let (sw, gap) = (theme.legend_swatch, theme.legend_swatch_gap);
    let mut marks = Vec::new();
    for (item, r) in legend.items.iter().zip(&layout.legend_items) {
        let cy = r.y + theme.legend_size.max(sw) / 2.0;
        marks.push(Mark::Line {
            a: Pt::new(r.x, cy),
            b: Pt::new(r.x + sw, cy),
            stroke: Stroke {
                color: item.color,
                width: theme.series_width,
                dash: None,
                join: Join::Miter,
                cap: Cap::Butt,
                snap: false,
            },
        });
        if item.marker {
            marks.push(Mark::Point {
                at: Pt::new(r.x + sw / 2.0, cy),
                radius: MARKER_RADIUS,
                style: PointStyle {
                    fill: item.color,
                    stroke: None,
                },
                hit: None,
            });
        }
        marks.push(Mark::Text {
            at: Pt::new(r.x + sw + gap, cy),
            text: item.label.clone(),
            font: Font {
                family: theme.font_family.clone(),
                size: theme.legend_size,
                weight: theme.legend_weight,
                italic: false,
            },
            anchor: Anchor {
                h: HAlign::Start,
                v: VAlign::Middle,
            },
            color: theme.text,
            rotate_deg: 0.0,
            role: TextRole::Legend,
        });
    }
    marks
}
