//! A whole empty chart as a scene: layout, scales and guides, no data marks.
//!
//! Test-only builders (X16): public and hidden from docs, not behind a feature; the linker
//! drops them from wasm. `examples/dump_scenes.rs` writes the result of [`default_empty_chart`]
//! to `tests/fixtures/empty-axes.scene.json`, which the renderers and the conformance suite
//! draw.

use super::{GridOptions, axis_marks, axis_ticks, grid_marks, tick_count, title_marks};
use crate::layout::{AxisId, LayoutInput, compute_layout};
use crate::scale::{ContinuousScale, LinearScale};
use crate::scene::{Scene, Size};
use crate::text::{FixedMetrics, TextMeasure};
use crate::theme::Theme;

/// Builds the scene of an empty chart: gridlines, axis lines and ticks, tick labels, axis
/// titles and the chart title, in that order (X guides before Y guides).
///
/// Styles and background come from `theme`. Scales are linear. Inside the layout's tick-label callback a scale over `[0, length]` is
/// niced with `tick_count(length, spacing)`; after layout both scales are rebuilt from the
/// original domains over the final plot, niced again at the final length, and the final ticks
/// come from [`axis_ticks`]. A final label wider than layout measured is accepted.
/// A non-finite domain gives a scene with no marks.
#[allow(clippy::too_many_arguments)]
pub fn empty_chart(
    size: Size,
    x_domain: [f64; 2],
    y_domain: [f64; 2],
    title: Option<&str>,
    x_title: Option<&str>,
    y_title: Option<&str>,
    grid: GridOptions,
    theme: &Theme,
    measure: &dyn TextMeasure,
) -> Scene {
    let guide = &theme.guide_style();
    let layout_style = &theme.layout_style();
    let mut scene = Scene::new(size, theme.background);
    let nice = |domain: [f64; 2], range: [f64; 2], spacing: f32| -> Option<LinearScale> {
        let len = (range[1] - range[0]).abs() as f32;
        LinearScale::new(domain, range)
            .ok()
            .map(|s| s.nice(tick_count(len, spacing)))
    };

    let input = LayoutInput {
        size,
        title,
        x_title,
        y_title,
        legend: None,
        x_tick_suffix: None,
        y_tick_suffix: None,
    };
    let layout = compute_layout(&input, layout_style, measure, &mut |axis, len| {
        let (domain, spacing) = match axis {
            AxisId::X => (x_domain, guide.min_tick_spacing_x),
            AxisId::Y => (y_domain, guide.min_tick_spacing_y),
        };
        let len = f64::from(len);
        nice(domain, [0.0, len], spacing)
            .map(|s| {
                s.ticks(tick_count(len as f32, spacing))
                    .into_iter()
                    .map(|t| t.label)
                    .collect()
            })
            .unwrap_or_default()
    });

    let plot = layout.plot;
    let (px, py) = (f64::from(plot.x), f64::from(plot.y));
    let (pr, pb) = (px + f64::from(plot.w), py + f64::from(plot.h));
    let (Some(x), Some(y)) = (
        nice(x_domain, [px, pr], guide.min_tick_spacing_x),
        nice(y_domain, [pb, py], guide.min_tick_spacing_y),
    ) else {
        return scene;
    };

    let x_ticks = axis_ticks(AxisId::X, &layout, &x, guide, measure, None);
    let y_ticks = axis_ticks(AxisId::Y, &layout, &y, guide, measure, None);
    let x_marks = axis_marks(AxisId::X, &layout, &x, &x_ticks, x_title, guide);
    let y_marks = axis_marks(AxisId::Y, &layout, &y, &y_ticks, y_title, guide);

    scene
        .marks
        .extend(grid_marks(&layout, &x, &y, &x_ticks, &y_ticks, grid, guide));
    scene.marks.extend(x_marks.lines);
    scene.marks.extend(y_marks.lines);
    scene.marks.extend(x_marks.text);
    scene.marks.extend(y_marks.text);
    scene.marks.extend(title_marks(&layout, title, guide));
    scene
}

/// The scene behind `tests/fixtures/empty-axes.scene.json` and the `empty-chart` snapshot
/// (X11 defaults): 640 by 400, x `[0, 100]`, y `[0, 1]`, title `Empty chart`, axis titles `x`
/// and `y`, default grid, `Theme::light()`, `FixedMetrics`.
pub fn default_empty_chart() -> Scene {
    empty_chart(
        Size { w: 640.0, h: 400.0 },
        [0.0, 100.0],
        [0.0, 1.0],
        Some("Empty chart"),
        Some("x"),
        Some("y"),
        GridOptions::default(),
        &Theme::light(),
        &FixedMetrics,
    )
}
