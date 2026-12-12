//! Layout of the plot rect, axes, title and legend (pipeline stage 6).

mod legend;
mod style;

pub use style::LayoutStyle;

use crate::scene::{Rect, Size};
use crate::text::TextMeasure;
use serde::Serialize;

/// Which axis a tick-label request is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AxisId {
    /// Horizontal axis along the bottom of the plot.
    X,
    /// Vertical axis on the left of the plot.
    Y,
}

/// What layout needs to know about the chart.
#[derive(Debug, Clone, Copy)]
pub struct LayoutInput<'a> {
    /// Chart size in CSS px.
    pub size: Size,
    /// Chart title; `None` or empty means no title.
    pub title: Option<&'a str>,
    /// X axis title.
    pub x_title: Option<&'a str>,
    /// Y axis title.
    pub y_title: Option<&'a str>,
    /// Legend entry labels; `None` or empty means no legend.
    pub legend: Option<&'a [String]>,
    /// Text appended to every non-empty x tick label before measuring (e.g. `%`).
    pub x_tick_suffix: Option<&'a str>,
    /// Text appended to every non-empty y tick label before measuring (e.g. `%`).
    pub y_tick_suffix: Option<&'a str>,
}

/// Computed boxes, in CSS px, chart space. Rounded to 0.01 px.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Layout {
    /// The plot area.
    pub plot: Rect,
    /// Title row, left-aligned over the plot.
    pub title: Option<Rect>,
    /// X axis band (ticks and labels) below the plot.
    pub x_axis: Rect,
    /// Y axis band (ticks and labels) left of the plot.
    pub y_axis: Rect,
    /// X axis title row.
    pub x_title: Option<Rect>,
    /// Y axis title column (unrotated box).
    pub y_title: Option<Rect>,
    /// Legend block above the plot.
    pub legend: Option<Rect>,
    /// One rect per legend entry (swatch + label), chart space.
    pub legend_items: Vec<Rect>,
}

const ZERO: Rect = Rect {
    x: 0.0,
    y: 0.0,
    w: 0.0,
    h: 0.0,
};

impl Layout {
    fn degenerate() -> Layout {
        Layout {
            plot: ZERO,
            title: None,
            x_axis: ZERO,
            y_axis: ZERO,
            x_title: None,
            y_title: None,
            legend: None,
            legend_items: Vec::new(),
        }
    }
}

fn r2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect {
        x: r2(x),
        y: r2(y),
        w: r2(w),
        h: r2(h),
    }
}

fn non_empty(s: Option<&str>) -> Option<&str> {
    s.filter(|s| !s.is_empty())
}

/// Computes where the plot area and every guide go.
///
/// ```text
///  +--------------------------------------------------+
///  |  padding                                         |
///  |     +-- y title ---+-- title (over plot) ------+ |
///  |     | (rotated,    |  legend rows (wrap)       | |
///  |     |  one column) +---------------------------+ |
///  |     |    +--------+ +-------------------------+ |
///  |     |    | y axis | |                         | |
///  |     |    | ticks, | |          plot           | |
///  |     |    | labels | |                         | |
///  |     |    +--------+ +-------------------------+ |
///  |     |               |  x axis: ticks, labels   | |
///  |     |               |  x title                 | |
///  |  padding                                         |
///  +--------------------------------------------------+
/// ```
///
/// Top to bottom: padding, title row + `title_gap`, legend rows + `legend_gap`, plot, x axis
/// (`tick_length + tick_padding + tick_font.size`), x title row + `axis_title_gap`, padding.
/// Left to right: padding, y title column + `axis_title_gap`, y axis (`tick_length +
/// tick_padding` + widest y label), plot, right margin for the overhang of the last x label,
/// padding. Text rows are `font.size` tall.
///
/// `tick_labels(axis, length)` returns the tick labels for an axis of `length` px. Y is asked
/// at most twice (estimated, then real plot height; the axis width is the larger of the two)
/// and X once (at the provisional plot width). Rows of the legend depend on the plot width,
/// so horizontal layout comes first; the legend is not re-wrapped if the second Y pass widens
/// the axis.
///
/// If the plot would be under 1 px in either direction, or the size is not finite, every rect
/// is zero-sized at the origin and the optional rects are `None` (`tick_labels` may then not
/// have been called). Never panics.
pub fn compute_layout(
    input: &LayoutInput,
    style: &LayoutStyle,
    measure: &dyn TextMeasure,
    tick_labels: &mut dyn FnMut(AxisId, f32) -> Vec<String>,
) -> Layout {
    let mut tick_labels = |axis: AxisId, len: f32| {
        let mut labels = tick_labels(axis, len);
        let suffix = match axis {
            AxisId::X => input.x_tick_suffix,
            AxisId::Y => input.y_tick_suffix,
        };
        if let Some(suffix) = suffix {
            for l in labels.iter_mut().filter(|l| !l.is_empty()) {
                l.push_str(suffix);
            }
        }
        labels
    };
    let Size {
        w: width,
        h: height,
    } = input.size;
    if !width.is_finite() || !height.is_finite() {
        return Layout::degenerate();
    }
    let title = non_empty(input.title);
    let x_title = non_empty(input.x_title);
    let y_title = non_empty(input.y_title);
    let legend_labels = input.legend.filter(|l| !l.is_empty());

    let pad = style.padding;
    let title_rows = title.map_or(0.0, |_| style.title_font.size + style.title_gap);
    let x_axis_h = style.tick_length + style.tick_padding + style.tick_font.size;
    let x_title_rows = x_title.map_or(0.0, |_| style.axis_title_font.size + style.axis_title_gap);
    let y_title_col = y_title.map_or(0.0, |_| style.axis_title_font.size + style.axis_title_gap);

    let axis_width = |labels: &[String]| {
        let widest = labels
            .iter()
            .map(|l| measure.width(l, &style.tick_font))
            .fold(0.0f32, f32::max);
        style.tick_length + style.tick_padding + widest
    };

    // 1. Pass 1: Y labels at an estimated height (no legend rows).
    let fixed = pad * 2.0 + title_rows + x_axis_h + x_title_rows;
    let y_w1 = axis_width(&tick_labels(AxisId::Y, (height - fixed).max(0.0)));

    // 2. Provisional plot width.
    let prov_w = width - pad * 2.0 - y_title_col - y_w1;

    // 3. X labels once; right margin for the overhang of the last label.
    let x_labels = tick_labels(AxisId::X, prov_w.max(0.0));
    let widest_x = x_labels
        .iter()
        .map(|l| measure.width(l, &style.tick_font))
        .fold(0.0f32, f32::max);
    let mut plot_w = prov_w - (widest_x / 2.0 - pad).max(0.0);

    // 4. Legend rows from the final plot width.
    let legend_rows = legend_labels.map(|l| legend::wrap(l, plot_w, style, measure));
    let legend_block = legend_rows
        .as_ref()
        .map_or(0.0, |l| l.height + style.legend_gap);

    // 5. Real plot height, pass 2, growth of the y axis.
    let plot_h = height - fixed - legend_block;
    let y_w2 = axis_width(&tick_labels(AxisId::Y, plot_h.max(0.0)));
    let y_w = y_w1.max(y_w2);
    plot_w -= y_w - y_w1;

    // 6. Degenerate check.
    if !(plot_w >= 1.0 && plot_h >= 1.0) {
        return Layout::degenerate();
    }

    let plot_x = pad + y_title_col + y_w;
    let plot_y = pad + title_rows + legend_block;
    let x_axis_y = plot_y + plot_h;
    let y_axis_x = plot_x - y_w;

    let legend = legend_rows
        .as_ref()
        .map(|l| rect(plot_x, pad + title_rows, l.widest_row.min(plot_w), l.height));
    let legend_items = legend_rows
        .as_ref()
        .map(|l| {
            l.items
                .iter()
                .map(|i| rect(plot_x + i.x, pad + title_rows + i.y, i.w, i.h))
                .collect()
        })
        .unwrap_or_default();

    Layout {
        plot: rect(plot_x, plot_y, plot_w, plot_h),
        title: title.map(|_| rect(plot_x, pad, plot_w, style.title_font.size)),
        x_axis: rect(plot_x, x_axis_y, plot_w, x_axis_h),
        y_axis: rect(y_axis_x, plot_y, y_w, plot_h),
        x_title: x_title.map(|_| {
            rect(
                plot_x,
                x_axis_y + x_axis_h + style.axis_title_gap,
                plot_w,
                style.axis_title_font.size,
            )
        }),
        y_title: y_title.map(|_| {
            let w = style.axis_title_font.size;
            rect(y_axis_x - style.axis_title_gap - w, plot_y, w, plot_h)
        }),
        legend,
        legend_items,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::FixedMetrics;

    fn labels(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    fn y_default() -> Vec<String> {
        labels(&["0", "20", "40", "60", "80", "100"])
    }

    fn x_default() -> Vec<String> {
        labels(&["0", "2", "4", "6", "8", "10"])
    }

    fn y_wide() -> Vec<String> {
        labels(&["0", "250,000", "500,000", "750,000", "1,000,000"])
    }

    /// Runs layout and returns it with the (Y, X) call counts.
    fn run(input: &LayoutInput, y: Vec<String>) -> (Layout, usize, usize) {
        let (mut ny, mut nx) = (0, 0);
        let layout = compute_layout(
            input,
            &LayoutStyle::test_fixture(),
            &FixedMetrics,
            &mut |axis, _| match axis {
                AxisId::Y => {
                    ny += 1;
                    y.clone()
                }
                AxisId::X => {
                    nx += 1;
                    x_default()
                }
            },
        );
        (layout, ny, nx)
    }

    fn input(w: f32, h: f32) -> LayoutInput<'static> {
        LayoutInput {
            size: Size { w, h },
            title: None,
            x_title: None,
            y_title: None,
            legend: None,
            x_tick_suffix: None,
            y_tick_suffix: None,
        }
    }

    #[test]
    fn y_tick_suffix_widens_the_y_axis() {
        let plain = run(&input(640.0, 400.0), y_default()).0;
        let with = LayoutInput {
            y_tick_suffix: Some("%"),
            ..input(640.0, 400.0)
        };
        let suffixed = run(&with, y_default()).0;
        assert!(suffixed.y_axis.w > plain.y_axis.w);
        assert!(suffixed.plot.w < plain.plot.w);
        // Empty labels stay empty.
        let with_empty = run(&with, labels(&["", "0"])).0;
        assert!(with_empty.y_axis.w > 0.0);
    }

    fn series() -> Vec<String> {
        (1..=10).map(|i| format!("Series {i}")).collect()
    }

    const EPS: f32 = 0.011;

    fn disjoint(a: &Rect, b: &Rect) -> bool {
        a.x + a.w <= b.x + EPS
            || b.x + b.w <= a.x + EPS
            || a.y + a.h <= b.y + EPS
            || b.y + b.h <= a.y + EPS
    }

    fn check_invariants(l: &Layout) {
        for other in [Some(l.x_axis), Some(l.y_axis), l.title, l.legend]
            .into_iter()
            .flatten()
        {
            assert!(
                disjoint(&l.plot, &other),
                "{:?} overlaps {:?}",
                l.plot,
                other
            );
        }
        if let Some(t) = l.title {
            assert_eq!(t.x, l.plot.x);
        }
        if let Some(g) = l.legend {
            assert_eq!(g.x, l.plot.x);
        }
    }

    #[test]
    fn case1_plain_640x400() {
        let (l, ny, nx) = run(&input(640.0, 400.0), y_default());
        check_invariants(&l);
        assert!(ny <= 2 && nx <= 1);
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn case2_titles() {
        let mut i = input(640.0, 400.0);
        i.title = Some("Chart title");
        i.x_title = Some("Time (s)");
        i.y_title = Some("Value");
        let (l, ny, nx) = run(&i, y_default());
        check_invariants(&l);
        assert!(ny <= 2 && nx <= 1);
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn case3_wide_y_labels() {
        let mut i = input(300.0, 200.0);
        i.title = Some("Chart title");
        let (l, ny, nx) = run(&i, y_wide());
        check_invariants(&l);
        assert!(ny <= 2 && nx <= 1);
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn case4_legend_wrap() {
        let entries = series();
        let mut i = input(600.0, 300.0);
        i.title = Some("Chart title");
        i.legend = Some(&entries);
        let (l, ny, nx) = run(&i, y_default());
        check_invariants(&l);
        assert!(ny <= 2 && nx <= 1);
        assert_eq!(l.legend_items.len(), 10);
        assert!(l.legend.unwrap().h > 12.0 + 0.01, "wraps to 2+ rows");
        for it in &l.legend_items {
            assert!(it.x >= l.plot.x && it.x + it.w <= l.plot.x + l.plot.w + EPS);
        }
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn case5_degenerate_small() {
        let mut i = input(40.0, 30.0);
        i.title = Some("Chart title");
        let (l, _, _) = run(&i, y_default());
        assert_eq!(l, Layout::degenerate());
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn case6_zero_size() {
        let (l, ny, nx) = run(&input(0.0, 0.0), y_default());
        assert_eq!(l, Layout::degenerate());
        assert!(ny <= 2 && nx <= 1);
        insta::assert_yaml_snapshot!(l);
    }

    #[test]
    fn non_finite_and_negative_sizes_are_degenerate() {
        for (w, h) in [
            (f32::NAN, 100.0),
            (100.0, f32::INFINITY),
            (-5.0, 300.0),
            (300.0, -5.0),
        ] {
            let (l, _, _) = run(&input(w, h), y_default());
            assert_eq!(l, Layout::degenerate());
        }
    }

    #[test]
    fn empty_legend_and_titles_count_as_none() {
        let none: [String; 0] = [];
        let mut i = input(640.0, 400.0);
        i.title = Some("");
        i.x_title = Some("");
        i.y_title = Some("");
        i.legend = Some(&none);
        let (l, _, _) = run(&i, y_default());
        let (plain, _, _) = run(&input(640.0, 400.0), y_default());
        assert_eq!(l, plain);
        assert!(l.legend.is_none() && l.legend_items.is_empty());
    }

    #[test]
    fn no_labels_gives_bare_axis_width() {
        let (l, _, _) = run(&input(640.0, 400.0), vec![]);
        assert_eq!(l.y_axis.w, 8.0);
        assert_eq!(l.plot.x, 24.0);
    }
}
