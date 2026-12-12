//! Snapshots of the line chart (WART-30, X16) built through the generic pipeline, with the
//! X11 fixtures: 640x400, light theme, `FixedMetrics`, UTC.
#![cfg(feature = "testing")]

#[path = "../../wasmchart-core/tests/common/gen.rs"]
mod rng;

use serde_json::{Value, json};
use wasmchart_core::charts::line::Line;
use wasmchart_core::charts::{Built, build_in_zone};
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::scene::{Curve, Mark, Scene, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_render::testing::__insta::Settings;
use wasmchart_render::{SvgOptions, assert_svg_snapshot, render_svg};

const SIZE: Size = Size { w: 640.0, h: 400.0 };

fn dataset(x: Column, y: Vec<f64>) -> DataSet {
    DataSet::from_columns(
        "d",
        vec![("x".to_string(), x), ("y".to_string(), Column::F64(y))],
    )
    .unwrap()
}

fn index_x(n: usize) -> Column {
    Column::F64((0..n).map(|i| i as f64).collect())
}

/// `{ "type": "line", ... }` over series ids `a`, `b`, `c` reading datasets 0, 1, 2.
fn spec(n_series: usize, extra: Value) -> Value {
    let series: Vec<Value> = (0..n_series)
        .map(|i| {
            let id = ["a", "b", "c"][i];
            json!({ "id": id, "data": { "$data": i } })
        })
        .collect();
    let mut v = json!({
        "type": "line",
        "x": { "field": "x" },
        "y": { "field": "y" },
        "series": series,
    });
    if let (Some(v), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        v.extend(e.clone());
    }
    v
}

fn build(spec: Value, data: Vec<DataSet>) -> Built<Line> {
    // UTC (offset 0) for time axes, whatever the machine's zone.
    build_in_zone::<Line>(spec, data, SIZE, &FixedMetrics, |_| 0.0)
        .unwrap_or_else(|e| panic!("build failed: {e}"))
}

/// `line-3x20`: x 0..19, y = `walk(20)` three times on one seed-42 generator.
fn three_by_twenty() -> Vec<DataSet> {
    let mut g = rng::Gen::new(42);
    (0..3).map(|_| dataset(index_x(20), g.walk(20))).collect()
}

fn fixture_3x20(curve: Option<&str>) -> Built<Line> {
    let extra = curve.map_or(json!({}), |c| json!({ "curve": c }));
    build(spec(3, extra), three_by_twenty())
}

fn gaps() -> Built<Line> {
    let mut y = rng::Gen::new(42).walk(20);
    for i in [0, 5, 6, 9, 11, 19] {
        y[i] = f64::NAN;
    }
    build(spec(1, json!({})), vec![dataset(index_x(20), y)])
}

fn time_x() -> Built<Line> {
    let day = 86_400_000.0;
    let start = 1_767_225_600_000.0; // Date.UTC(2026, 0, 1)
    let x = Column::Time((0..20).map(|i| start + f64::from(i) * day).collect());
    let y = rng::Gen::new(42).walk(20);
    build(spec(1, json!({})), vec![dataset(x, y)])
}

fn log_y() -> Built<Line> {
    let mut y: Vec<f64> = (0..20).map(|i| 10f64.powf(f64::from(i) / 5.0)).collect();
    y[7] = 0.0;
    let mut s = spec(1, json!({}));
    s["y"] = json!({ "field": "y", "scale": "log" });
    build(s, vec![dataset(index_x(20), y)])
}

fn empty() -> Built<Line> {
    build(spec(0, json!({})), Vec::new())
}

fn single_point() -> Built<Line> {
    build(
        spec(1, json!({})),
        vec![dataset(Column::F64(vec![0.0]), vec![1.0])],
    )
}

/// The scene as an insta binary snapshot `tests/snapshots/scene__<name>.snap.json`; the
/// conformance cases render it on every backend (WART-27).
fn assert_scene_snapshot(name: &str, scene: &Scene) {
    let mut settings = Settings::clone_current();
    settings.set_snapshot_path(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/snapshots"
    ));
    settings.set_prepend_module_to_snapshot(false);
    settings.bind(|| {
        wasmchart_render::testing::__insta::assert_binary_snapshot!(
            &format!("scene__{name}.json"),
            scene.to_json().into_bytes()
        );
    });
}

fn svg(b: &Built<Line>) -> String {
    render_svg(&b.scene, &SvgOptions::default())
}

fn path_count(scene: &Scene) -> usize {
    scene
        .marks
        .iter()
        .filter(|m| matches!(m, Mark::Path { .. }))
        .count()
}

#[test]
fn line_linear() {
    let b = fixture_3x20(Some("linear"));
    assert_svg_snapshot!("line-linear", &b.scene);
    assert_scene_snapshot("line-linear", &b.scene);
}

#[test]
fn line_step() {
    let b = fixture_3x20(Some("step"));
    assert_svg_snapshot!("line-step", &b.scene);
    assert_scene_snapshot("line-step", &b.scene);
}

#[test]
fn line_monotone() {
    let b = fixture_3x20(Some("monotone"));
    assert_svg_snapshot!("line-monotone", &b.scene);
    assert_scene_snapshot("line-monotone", &b.scene);
}

#[test]
fn line_gaps() {
    let b = gaps();
    assert_svg_snapshot!("line-gaps", &b.scene);
    assert_scene_snapshot("line-gaps", &b.scene);
}

#[test]
fn line_time_x() {
    assert_svg_snapshot!("line-time-x", &time_x().scene);
}

#[test]
fn line_log_y() {
    assert_svg_snapshot!("line-log-y", &log_y().scene);
}

#[test]
fn line_empty() {
    assert_svg_snapshot!("line-empty", &empty().scene);
}

#[test]
fn line_single_point() {
    assert_svg_snapshot!("line-single-point", &single_point().scene);
}

#[test]
fn no_curve_is_linear_byte_for_byte() {
    assert_eq!(svg(&fixture_3x20(None)), svg(&fixture_3x20(Some("linear"))));
}

#[test]
fn log_y_warns_once_about_the_zero() {
    let b = log_y();
    let codes: Vec<_> = b
        .warnings
        .iter()
        .map(|w| (w.code, w.path.as_str()))
        .collect();
    assert_eq!(codes, [("W010", "y")]);
    assert!(!svg(&b).contains("W010"));
}

#[test]
fn series_strokes_follow_the_palette_two_px_wide() {
    // The SVG writer lower-cases hex colours: #0072B2 is written `#0072b2`.
    let svg = svg(&fixture_3x20(Some("linear")));
    let paths: Vec<&str> = svg.lines().filter(|l| l.starts_with("<path")).collect();
    assert_eq!(paths.len(), 3);
    for (p, colour) in paths.iter().zip(["#0072b2", "#e69f00", "#009e73"]) {
        assert!(p.contains(&format!("stroke=\"{colour}\"")), "{p}");
        assert!(p.contains("stroke-width=\"2\""), "{p}");
    }
}

#[test]
fn marks_follow_the_runs() {
    let scene = gaps().scene;
    let draws: Vec<(&str, usize, u32)> = scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Path { pts, hit, .. } => Some(("path", pts.len(), hit.unwrap().index)),
            Mark::Point {
                radius, hit, style, ..
            } => {
                assert_eq!((*radius, style.stroke.is_none()), (3.0, true));
                Some(("point", 1, hit.unwrap().index))
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        draws,
        [
            ("path", 4, 1),
            ("path", 2, 7),
            ("path", 7, 12),
            ("point", 1, 10)
        ]
    );
}

#[test]
fn single_point_is_one_dot() {
    let scene = single_point().scene;
    assert_eq!(path_count(&scene), 0);
    let dots = scene
        .marks
        .iter()
        .filter(|m| matches!(m, Mark::Point { .. }))
        .count();
    assert_eq!(dots, 1);
}

#[test]
fn empty_has_axes_only() {
    let scene = empty().scene;
    assert_eq!(path_count(&scene), 0);
    assert!(!scene.marks.is_empty());
}

#[test]
fn curves_reach_the_scene() {
    for (name, curve) in [("step", Curve::Step), ("monotone", Curve::Monotone)] {
        let scene = fixture_3x20(Some(name)).scene;
        let curves: Vec<_> = scene
            .marks
            .iter()
            .filter_map(|m| match m {
                Mark::Path { curve, .. } => Some(*curve),
                _ => None,
            })
            .collect();
        assert_eq!(curves, [curve; 3]);
    }
}

#[test]
fn one_million_points_make_one_path() {
    let n = 1_000_000;
    let y = rng::Gen::new(42).walk(n);
    let b = build(spec(1, json!({})), vec![dataset(index_x(n), y)]);
    let lens: Vec<usize> = b
        .scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Path { pts, .. } => Some(pts.len()),
            _ => None,
        })
        .collect();
    assert_eq!(lens, [n]);
}
