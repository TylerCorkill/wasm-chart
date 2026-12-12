//! Gridlines.

use super::{GridOptions, GuideStyle, r2};
use crate::layout::Layout;
use crate::scale::{ContinuousScale, Tick};
use crate::scene::{Mark, Pt};

/// A gridline is skipped when it lies this close to the axis line (CSS px).
const AXIS_EPSILON: f32 = 0.5;

/// One gridline per tick across the full plot, vertical for x and horizontal for y, as
/// enabled by `grid`. Lines at the left edge (x) or bottom edge (y), where the axis lines are,
/// are skipped; top and right ones are drawn. X lines come first, then y lines, each in
/// ascending tick order. Ticks at non-finite positions are dropped. Degenerate layout: none.
pub fn grid_marks(
    layout: &Layout,
    x: &dyn ContinuousScale,
    y: &dyn ContinuousScale,
    x_ticks: &[Tick],
    y_ticks: &[Tick],
    grid: GridOptions,
    style: &GuideStyle,
) -> Vec<Mark> {
    let mut marks = Vec::new();
    if super::is_degenerate(layout) {
        return marks;
    }
    let plot = layout.plot;
    let (right, bottom) = (plot.x + plot.w, plot.y + plot.h);
    let line = |a: Pt, b: Pt| Mark::Line {
        a,
        b,
        stroke: style.grid.clone(),
    };
    if grid.x {
        for t in x_ticks {
            let px = r2(x.map(t.value) as f32);
            if px.is_finite() && (px - plot.x).abs() > AXIS_EPSILON {
                marks.push(line(Pt::new(px, plot.y), Pt::new(px, bottom)));
            }
        }
    }
    if grid.y {
        for t in y_ticks {
            let py = r2(y.map(t.value) as f32);
            if py.is_finite() && (py - bottom).abs() > AXIS_EPSILON {
                marks.push(line(Pt::new(plot.x, py), Pt::new(right, py)));
            }
        }
    }
    marks
}
