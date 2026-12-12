use super::*;
use crate::layout::{AxisId, Layout};
use crate::scale::{ContinuousScale, LinearScale};
use crate::scene::{Anchor, HAlign, Mark, Rect, Size, TextRole, VAlign};
use crate::text::FixedMetrics;
use fixture::{default_empty_chart, empty_chart};

fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect { x, y, w, h }
}

/// A hand-made layout: plot at (50, 20), 200 x 100, titles present.
fn layout() -> Layout {
    Layout {
        plot: rect(50.0, 20.0, 200.0, 100.0),
        title: Some(rect(50.0, 4.0, 200.0, 14.0)),
        x_axis: rect(50.0, 120.0, 200.0, 20.0),
        y_axis: rect(20.0, 20.0, 30.0, 100.0),
        x_title: Some(rect(50.0, 148.0, 200.0, 12.0)),
        y_title: Some(rect(0.0, 20.0, 12.0, 100.0)),
        legend: None,
        legend_items: Vec::new(),
    }
}

fn degenerate() -> Layout {
    Layout {
        plot: rect(0.0, 0.0, 0.0, 0.0),
        title: None,
        x_axis: rect(0.0, 0.0, 0.0, 0.0),
        y_axis: rect(0.0, 0.0, 0.0, 0.0),
        x_title: None,
        y_title: None,
        legend: None,
        legend_items: Vec::new(),
    }
}

fn scales(l: &Layout, x: [f64; 2], y: [f64; 2]) -> (LinearScale, LinearScale) {
    let p = l.plot;
    (
        LinearScale::new(x, [f64::from(p.x), f64::from(p.x + p.w)]).unwrap(),
        LinearScale::new(y, [f64::from(p.y + p.h), f64::from(p.y)]).unwrap(),
    )
}

fn horizontal(m: &Mark) -> bool {
    matches!(m, Mark::Line { a, b, .. } if a.y == b.y)
}

fn vertical(m: &Mark) -> bool {
    matches!(m, Mark::Line { a, b, .. } if a.x == b.x)
}

#[test]
fn tick_count_is_floor_of_ratio_with_a_floor_of_two() {
    assert_eq!(tick_count(576.0, 80.0), 7);
    assert_eq!(tick_count(306.0, 40.0), 7);
    assert_eq!(tick_count(80.0, 80.0), 2);
    assert_eq!(tick_count(100.0, 80.0), 2);
    assert_eq!(tick_count(0.0, 80.0), 2);
    assert_eq!(tick_count(1000.0, 80.0), 12);
}

#[test]
fn tick_count_edges_give_two() {
    assert_eq!(tick_count(f32::NAN, 80.0), 2);
    assert_eq!(tick_count(f32::INFINITY, 80.0), 2);
    assert_eq!(tick_count(-5.0, 80.0), 2);
    assert_eq!(tick_count(500.0, f32::NAN), 2);
    assert_eq!(tick_count(500.0, 0.0), 2);
    assert_eq!(tick_count(500.0, -10.0), 2);
}

#[test]
fn default_grid_is_y_only() {
    assert_eq!(GridOptions::default(), GridOptions { x: false, y: true });
    let l = layout();
    let (x, y) = scales(&l, [0.0, 100.0], [0.0, 1.0]);
    let style = GuideStyle::test_fixture();
    let xt = axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None);
    let yt = axis_ticks(AxisId::Y, &l, &y, &style, &FixedMetrics, None);
    let marks = grid_marks(&l, &x, &y, &xt, &yt, GridOptions::default(), &style);
    assert!(!marks.is_empty());
    assert!(marks.iter().all(horizontal));
}

#[test]
fn x_only_grid_gives_vertical_lines_only() {
    let l = layout();
    let (x, y) = scales(&l, [0.0, 100.0], [0.0, 1.0]);
    let style = GuideStyle::test_fixture();
    let xt = axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None);
    let yt = axis_ticks(AxisId::Y, &l, &y, &style, &FixedMetrics, None);
    let marks = grid_marks(
        &l,
        &x,
        &y,
        &xt,
        &yt,
        GridOptions { x: true, y: false },
        &style,
    );
    assert!(!marks.is_empty());
    assert!(marks.iter().all(vertical));
    let none = grid_marks(
        &l,
        &x,
        &y,
        &xt,
        &yt,
        GridOptions { x: false, y: false },
        &style,
    );
    assert!(none.is_empty());
}

#[test]
fn gridlines_are_skipped_at_the_axes_only() {
    let l = layout();
    let (x, y) = scales(&l, [0.0, 100.0], [0.0, 1.0]);
    let style = GuideStyle::test_fixture();
    let xt = axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None);
    let yt = axis_ticks(AxisId::Y, &l, &y, &style, &FixedMetrics, None);
    let marks = grid_marks(
        &l,
        &x,
        &y,
        &xt,
        &yt,
        GridOptions { x: true, y: true },
        &style,
    );
    let bottom = l.plot.y + l.plot.h;
    for m in &marks {
        let Mark::Line { a, b, stroke } = m else {
            panic!("grid marks are lines");
        };
        assert!(stroke.snap);
        assert_ne!(a.y, bottom, "no horizontal gridline on the x axis");
        assert!(
            !(a.x == l.plot.x && b.x == l.plot.x),
            "no vertical gridline on the y axis"
        );
    }
    // The tick at the domain minimum (y = 0, x = 0) is the one skipped; the top and right
    // ones (y = 1, x = 100) are drawn.
    assert_eq!(marks.iter().filter(|m| horizontal(m)).count(), yt.len() - 1);
    assert_eq!(marks.iter().filter(|m| vertical(m)).count(), xt.len() - 1);
    assert!(
        marks
            .iter()
            .any(|m| matches!(m, Mark::Line { a, .. } if a.y == l.plot.y))
    );
    assert!(
        marks
            .iter()
            .any(|m| matches!(m, Mark::Line { a, .. } if a.x == l.plot.x + l.plot.w))
    );
}

#[test]
fn x_labels_that_overlap_halve_the_tick_count() {
    let l = layout(); // plot 200 px wide
    let (x, _) = scales(&l, [0.0, 1e9], [0.0, 1.0]);
    let mut style = GuideStyle::test_fixture();
    style.min_tick_spacing_x = 20.0; // ten ticks, far too many for "100,000,000"
    let initial = x
        .ticks(tick_count(l.plot.w, style.min_tick_spacing_x))
        .len();
    let ticks = axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None);
    assert!(ticks.len() < initial, "{} < {initial}", ticks.len());
    let widths: Vec<f32> = ticks
        .iter()
        .map(|t| crate::text::TextMeasure::width(&FixedMetrics, &t.label, &style.tick_label_font))
        .collect();
    let gaps_ok = ticks.windows(2).enumerate().all(|(i, w)| {
        let (a, b) = (x.map(w[0].value) as f32, x.map(w[1].value) as f32);
        (b - widths[i + 1] / 2.0) - (a + widths[i] / 2.0) >= style.min_label_gap
    });
    assert!(gaps_ok || ticks.len() == 2, "{ticks:?}");
}

#[test]
fn two_overlapping_ticks_are_kept() {
    let mut l = layout();
    l.plot.w = 30.0;
    let (x, _) = scales(&l, [0.0, 1e12], [0.0, 1.0]);
    let ticks = axis_ticks(
        AxisId::X,
        &l,
        &x,
        &GuideStyle::test_fixture(),
        &FixedMetrics,
        None,
    );
    assert!(ticks.len() >= 2);
}

#[test]
fn degenerate_layout_gives_no_marks() {
    let l = degenerate();
    let x = LinearScale::new([0.0, 1.0], [0.0, 1.0]).unwrap();
    let style = GuideStyle::test_fixture();
    assert!(axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None).is_empty());
    let ticks = x.ticks(5);
    let m = axis_marks(AxisId::X, &l, &x, &ticks, Some("x"), &style);
    assert!(m.lines.is_empty() && m.text.is_empty());
    assert!(
        grid_marks(
            &l,
            &x,
            &x,
            &ticks,
            &ticks,
            GridOptions { x: true, y: true },
            &style
        )
        .is_empty()
    );
    assert!(title_marks(&l, Some("t"), &style).is_empty());
    let scene = empty_chart(
        Size { w: 10.0, h: 10.0 },
        [0.0, 1.0],
        [0.0, 1.0],
        Some("t"),
        Some("x"),
        Some("y"),
        GridOptions::default(),
        &crate::theme::Theme::light(),
        &FixedMetrics,
    );
    assert!(scene.marks.is_empty());
}

#[test]
fn y_title_is_rotated_and_centred_on_the_plot() {
    let l = layout();
    let (_, y) = scales(&l, [0.0, 1.0], [0.0, 1.0]);
    let style = GuideStyle::test_fixture();
    let ticks = axis_ticks(AxisId::Y, &l, &y, &style, &FixedMetrics, None);
    let m = axis_marks(AxisId::Y, &l, &y, &ticks, Some("Value"), &style);
    let Some(Mark::Text {
        at,
        rotate_deg,
        role,
        anchor,
        ..
    }) = m.text.last()
    else {
        panic!("title last");
    };
    assert_eq!(*rotate_deg, -90.0);
    assert_eq!(*role, TextRole::AxisTitle);
    assert_eq!(
        *anchor,
        Anchor {
            h: HAlign::Middle,
            v: VAlign::Middle
        }
    );
    assert_eq!((at.x, at.y), (6.0, 70.0));
}

#[test]
fn title_is_left_aligned_over_the_plot() {
    let l = layout();
    let style = GuideStyle::test_fixture();
    let marks = title_marks(&l, Some("Hello"), &style);
    let [
        Mark::Text {
            at,
            anchor,
            role,
            rotate_deg,
            ..
        },
    ] = marks.as_slice()
    else {
        panic!("one text mark");
    };
    assert_eq!(at.x, l.plot.x);
    assert_eq!((at.x, at.y), (l.title.unwrap().x, l.title.unwrap().y));
    assert_eq!(
        *anchor,
        Anchor {
            h: HAlign::Start,
            v: VAlign::Top
        }
    );
    assert_eq!(*role, TextRole::Title);
    assert_eq!(*rotate_deg, 0.0);
}

#[test]
fn empty_titles_and_missing_rects_give_no_title_marks() {
    let mut l = layout();
    let style = GuideStyle::test_fixture();
    assert!(title_marks(&l, Some(""), &style).is_empty());
    assert!(title_marks(&l, None, &style).is_empty());
    let (x, _) = scales(&l, [0.0, 1.0], [0.0, 1.0]);
    let ticks = x.ticks(3);
    let with = |l: &Layout, t| axis_marks(AxisId::X, l, &x, &ticks, t, &style).text.len();
    let base = with(&l, None);
    assert_eq!(with(&l, Some("")), base);
    assert_eq!(with(&l, Some("x")), base + 1);
    l.x_title = None;
    l.title = None;
    assert_eq!(with(&l, Some("x")), base);
    assert!(title_marks(&l, Some("t"), &style).is_empty());
}

#[test]
fn axis_geometry_and_anchors() {
    let l = layout();
    let (x, y) = scales(&l, [0.0, 100.0], [0.0, 1.0]);
    let style = GuideStyle::test_fixture();
    let xt = axis_ticks(AxisId::X, &l, &x, &style, &FixedMetrics, None);
    let m = axis_marks(AxisId::X, &l, &x, &xt, None, &style);
    // Domain line first, then one tick per tick; one label per tick.
    assert_eq!(m.lines.len(), 1 + xt.len());
    assert_eq!(m.text.len(), xt.len());
    let Mark::Line { a, b, stroke } = &m.lines[0] else {
        panic!()
    };
    assert_eq!((a.x, a.y, b.x, b.y), (50.0, 120.0, 250.0, 120.0));
    assert!(stroke.snap);
    let Mark::Line { a, b, .. } = &m.lines[1] else {
        panic!()
    };
    assert_eq!((a.x, a.y, b.x, b.y), (50.0, 120.0, 50.0, 124.0));
    let Mark::Text { at, anchor, .. } = &m.text[0] else {
        panic!()
    };
    assert_eq!((at.x, at.y), (50.0, 128.0));
    assert_eq!(
        *anchor,
        Anchor {
            h: HAlign::Middle,
            v: VAlign::Top
        }
    );

    let yt = axis_ticks(AxisId::Y, &l, &y, &style, &FixedMetrics, None);
    let m = axis_marks(AxisId::Y, &l, &y, &yt, None, &style);
    let Mark::Line { a, b, .. } = &m.lines[0] else {
        panic!()
    };
    assert_eq!((a.x, a.y, b.x, b.y), (50.0, 20.0, 50.0, 120.0));
    // Y ticks ascend from the bottom of the plot.
    let Mark::Line { a, b, .. } = &m.lines[1] else {
        panic!()
    };
    assert_eq!((a.x, a.y, b.x, b.y), (50.0, 120.0, 46.0, 120.0));
    let Mark::Text {
        at, anchor, role, ..
    } = &m.text[0]
    else {
        panic!()
    };
    assert_eq!((at.x, at.y), (42.0, 120.0));
    assert_eq!(
        *anchor,
        Anchor {
            h: HAlign::End,
            v: VAlign::Middle
        }
    );
    assert_eq!(*role, TextRole::TickLabel);
}

#[test]
fn ticks_outside_the_plot_are_dropped() {
    let l = layout();
    // The scale maps 0..100 to a range wider than the plot, so outer ticks fall outside.
    let x = LinearScale::new([0.0, 100.0], [0.0, 500.0]).unwrap();
    let ticks = axis_ticks(
        AxisId::X,
        &l,
        &x,
        &GuideStyle::test_fixture(),
        &FixedMetrics,
        None,
    );
    assert!(ticks.iter().all(|t| {
        let p = x.map(t.value);
        (50.0..=250.0).contains(&p)
    }));
    assert!(!ticks.is_empty());
}

#[test]
fn default_empty_chart_follows_the_mark_order() {
    let scene = default_empty_chart();
    assert_eq!(scene.size, Size { w: 640.0, h: 400.0 });
    let kinds: Vec<&str> = scene
        .marks
        .iter()
        .map(|m| match m {
            Mark::Line { stroke, .. } if stroke.color == GuideStyle::test_fixture().grid.color => {
                "grid"
            }
            Mark::Line { .. } => "line",
            Mark::Text {
                role: TextRole::TickLabel,
                ..
            } => "label",
            Mark::Text {
                role: TextRole::AxisTitle,
                ..
            } => "axis-title",
            Mark::Text {
                role: TextRole::Title,
                ..
            } => "title",
            _ => "other",
        })
        .collect();
    let first = |k: &str| kinds.iter().position(|x| *x == k).unwrap();
    let last = |k: &str| kinds.iter().rposition(|x| *x == k).unwrap();
    assert!(last("grid") < first("line"));
    assert!(last("line") < first("label"));
    assert_eq!(kinds.last(), Some(&"title"));
    assert!(scene.marks.iter().all(Mark::is_finite));
}

#[test]
fn tick_suffix_is_appended_to_labels() {
    let l = layout();
    let (_, y) = scales(&l, [0.0, 1.0], [0.0, 100.0]);
    let plain = axis_ticks(
        AxisId::Y,
        &l,
        &y,
        &GuideStyle::test_fixture(),
        &FixedMetrics,
        None,
    );
    let ticks = axis_ticks(
        AxisId::Y,
        &l,
        &y,
        &GuideStyle::test_fixture(),
        &FixedMetrics,
        Some("%"),
    );
    assert!(!ticks.is_empty());
    assert_eq!(ticks.len(), plain.len());
    for (t, p) in ticks.iter().zip(&plain) {
        assert_eq!(t.label, format!("{}%", p.label));
    }
}
