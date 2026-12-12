//! Axis lines, tick marks, tick labels and axis titles.

use super::{GuideStyle, is_degenerate, r2, tick_count};
use crate::layout::{AxisId, Layout};
use crate::scale::{ContinuousScale, Tick};
use crate::scene::{Anchor, HAlign, Mark, Pt, Stroke, TextRole, VAlign};
use crate::text::TextMeasure;

/// Tolerance when deciding whether a rounded tick position is inside the plot (CSS px).
const EDGE_EPSILON: f32 = 0.01;

/// The marks of one axis.
#[derive(Debug, Clone, PartialEq)]
pub struct AxisMarks {
    /// The domain line, then one tick mark per tick in ascending value order.
    pub lines: Vec<Mark>,
    /// One label per labelled tick in ascending order, then the axis title.
    pub text: Vec<Mark>,
}

fn position(scale: &dyn ContinuousScale, tick: &Tick) -> f32 {
    r2(scale.map(tick.value) as f32)
}

/// The final tick set of an axis: `scale.ticks(tick_count(...))` for the plot length, dropping
/// ticks whose rounded position is non-finite or outside the plot by more than 0.01 px. On the
/// x axis, if two adjacent labels are closer than `min_label_gap` (widths from `measure`),
/// the count is halved (`max(2, count / 2)`) and the ticks regenerated, down to 2 ticks; two
/// ticks that still overlap are kept. Ticks with an empty label (dense log ticks) do not count
/// for overlap. `tick_suffix` is appended to every non-empty label after the scale's own
/// formatting and before the overlap check, so overlap uses suffixed widths. Degenerate layout:
/// none. Gridlines and [`axis_marks`] both use this set.
pub fn axis_ticks(
    axis: AxisId,
    layout: &Layout,
    scale: &dyn ContinuousScale,
    style: &GuideStyle,
    measure: &dyn TextMeasure,
    tick_suffix: Option<&str>,
) -> Vec<Tick> {
    if is_degenerate(layout) {
        return Vec::new();
    }
    let plot = layout.plot;
    let (len, spacing, lo, hi) = match axis {
        AxisId::X => (plot.w, style.min_tick_spacing_x, plot.x, plot.x + plot.w),
        AxisId::Y => (plot.h, style.min_tick_spacing_y, plot.y, plot.y + plot.h),
    };
    let visible = |count: usize| -> Vec<Tick> {
        scale
            .ticks(count)
            .into_iter()
            .filter(|t| {
                let p = position(scale, t);
                p.is_finite() && p >= lo - EDGE_EPSILON && p <= hi + EDGE_EPSILON
            })
            .map(|mut t| {
                if let Some(s) = tick_suffix
                    && !t.label.is_empty()
                {
                    t.label.push_str(s);
                }
                t
            })
            .collect()
    };
    let mut count = tick_count(len, spacing);
    let mut ticks = visible(count);
    if axis == AxisId::X {
        while count > 2 && overlaps(&ticks, scale, style, measure) {
            count = (count / 2).max(2);
            ticks = visible(count);
        }
    }
    ticks
}

fn overlaps(
    ticks: &[Tick],
    scale: &dyn ContinuousScale,
    style: &GuideStyle,
    measure: &dyn TextMeasure,
) -> bool {
    let mut prev: Option<(f32, f32)> = None;
    for t in ticks.iter().filter(|t| !t.label.is_empty()) {
        let x = position(scale, t);
        let w = measure.width(&t.label, &style.tick_label_font);
        if let Some((px, pw)) = prev
            && (x - w / 2.0) - (px + pw / 2.0) < style.min_label_gap
        {
            return true;
        }
        prev = Some((x, w));
    }
    false
}

/// Domain line, tick marks, tick labels and the optional axis title of one axis.
///
/// The x domain line runs along the bottom of the plot with ticks going down; the y domain
/// line runs along the left with ticks going left. Line strokes come from the style (snapped).
/// X labels are `Middle`/`Top` below the ticks, y labels `End`/`Middle` left of them, both
/// role `TickLabel`. The y title is rotated -90 degrees about its anchor, centred on the
/// plot's vertical centre; the x title is centred under the plot. `Some("")` titles and a
/// `None` layout rect give no title mark. Degenerate layout: no marks.
pub fn axis_marks(
    axis: AxisId,
    layout: &Layout,
    scale: &dyn ContinuousScale,
    ticks: &[Tick],
    title: Option<&str>,
    style: &GuideStyle,
) -> AxisMarks {
    let mut out = AxisMarks {
        lines: Vec::new(),
        text: Vec::new(),
    };
    if is_degenerate(layout) {
        return out;
    }
    let plot = layout.plot;
    let (right, bottom) = (plot.x + plot.w, plot.y + plot.h);
    let line = |a: Pt, b: Pt, stroke: &Stroke| Mark::Line {
        a,
        b,
        stroke: stroke.clone(),
    };
    let label = |at: Pt, text: &str, anchor: Anchor| Mark::Text {
        at,
        text: text.to_string(),
        font: style.tick_label_font.clone(),
        anchor,
        color: style.tick_label_color,
        rotate_deg: 0.0,
        role: TextRole::TickLabel,
    };
    let finite: Vec<(f32, &Tick)> = ticks
        .iter()
        .map(|t| (position(scale, t), t))
        .filter(|(p, _)| p.is_finite())
        .collect();

    match axis {
        AxisId::X => {
            out.lines.push(line(
                Pt::new(plot.x, bottom),
                Pt::new(right, bottom),
                &style.axis,
            ));
            for (x, _) in &finite {
                out.lines.push(line(
                    Pt::new(*x, bottom),
                    Pt::new(*x, r2(bottom + style.tick_length)),
                    &style.tick,
                ));
            }
            let anchor = Anchor {
                h: HAlign::Middle,
                v: VAlign::Top,
            };
            let y = r2(bottom + style.tick_length + style.tick_padding);
            for (x, t) in &finite {
                if !t.label.is_empty() {
                    out.text.push(label(Pt::new(*x, y), &t.label, anchor));
                }
            }
        }
        AxisId::Y => {
            out.lines.push(line(
                Pt::new(plot.x, plot.y),
                Pt::new(plot.x, bottom),
                &style.axis,
            ));
            for (y, _) in &finite {
                out.lines.push(line(
                    Pt::new(plot.x, *y),
                    Pt::new(r2(plot.x - style.tick_length), *y),
                    &style.tick,
                ));
            }
            let anchor = Anchor {
                h: HAlign::End,
                v: VAlign::Middle,
            };
            let x = r2(plot.x - style.tick_length - style.tick_padding);
            for (y, t) in &finite {
                if !t.label.is_empty() {
                    out.text.push(label(Pt::new(x, *y), &t.label, anchor));
                }
            }
        }
    }

    let title = title.filter(|t| !t.is_empty());
    let rect = match axis {
        AxisId::X => layout.x_title,
        AxisId::Y => layout.y_title,
    };
    if let (Some(text), Some(rect)) = (title, rect) {
        let (at, rotate_deg) = match axis {
            AxisId::X => (
                Pt::new(r2(plot.x + plot.w / 2.0), r2(rect.y + rect.h / 2.0)),
                0.0,
            ),
            AxisId::Y => (
                Pt::new(r2(rect.x + rect.w / 2.0), r2(plot.y + plot.h / 2.0)),
                -90.0,
            ),
        };
        if at.is_finite() {
            out.text.push(Mark::Text {
                at,
                text: text.to_string(),
                font: style.axis_title_font.clone(),
                anchor: Anchor {
                    h: HAlign::Middle,
                    v: VAlign::Middle,
                },
                color: style.axis_title_color,
                rotate_deg,
                role: TextRole::AxisTitle,
            });
        }
    }
    out
}
