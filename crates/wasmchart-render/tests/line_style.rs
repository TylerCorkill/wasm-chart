//! Snapshots of series colours, the legend and point markers of the line chart (WART-31, X16),
//! with the X11 fixtures: 640x400 (the wrap case 320x240), `FixedMetrics`, UTC, generator
//! seeded 42, series `s1`..`sn` named `Series 1`..`Series n`, 20 points each.
#![cfg(feature = "testing")]

#[path = "../../wasmchart-core/tests/common/gen.rs"]
mod rng;

use serde_json::{Value, json};
use wasmchart_core::charts::line::Line;
use wasmchart_core::charts::{Built, build_in_zone};
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::scene::{Mark, Scene, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_render::testing::__insta::Settings;
use wasmchart_render::{SvgOptions, assert_svg_snapshot, render_svg};

const SIZE: Size = Size { w: 640.0, h: 400.0 };

fn dataset(y: Vec<f64>) -> DataSet {
    let x = Column::F64((0..y.len()).map(|i| i as f64).collect());
    DataSet::from_columns(
        "d",
        vec![("x".to_string(), x), ("y".to_string(), Column::F64(y))],
    )
    .unwrap()
}

/// `n` series over `walk(20)` on one seed-42 generator; `gaps` blanks points of `s1`.
fn data(n: usize, gaps: &[usize]) -> Vec<DataSet> {
    let mut g = rng::Gen::new(42);
    (0..n)
        .map(|i| {
            let mut y = g.walk(20);
            if i == 0 {
                for &k in gaps {
                    y[k] = f64::NAN;
                }
            }
            dataset(y)
        })
        .collect()
}

/// A line spec of `n` series; `extra` is merged over the top level, `series_extra` over
/// series `i` for each `(i, value)`.
fn spec(n: usize, extra: Value, series_extra: &[(usize, Value)]) -> Value {
    let series: Vec<Value> = (0..n)
        .map(|i| {
            let mut s = json!({
                "id": format!("s{}", i + 1),
                "name": format!("Series {}", i + 1),
                "data": { "$data": i },
            });
            for (k, e) in series_extra {
                if *k == i {
                    s.as_object_mut()
                        .unwrap()
                        .extend(e.as_object().unwrap().clone());
                }
            }
            s
        })
        .collect();
    let mut v = json!({
        "type": "line",
        "x": { "field": "x" },
        "y": { "field": "y" },
        "series": series,
    });
    v.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    v
}

fn build_at(spec: Value, data: Vec<DataSet>, size: Size) -> Built<Line> {
    build_in_zone::<Line>(spec, data, size, &FixedMetrics, |_| 0.0)
        .unwrap_or_else(|e| panic!("build failed: {e}"))
}

fn series(n: usize, extra: Value) -> Built<Line> {
    build_at(spec(n, extra, &[]), data(n, &[]), SIZE)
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

fn markers_gaps() -> Built<Line> {
    build_at(
        spec(3, json!({ "markers": true }), &[]),
        data(3, &[0, 5, 6, 9, 11, 19]),
        SIZE,
    )
}

#[test]
fn line_series_1() {
    assert_svg_snapshot!("line-series-1", &series(1, json!({})).scene);
    assert_svg_snapshot!(
        "line-series-1-dark",
        &series(1, json!({ "theme": "dark" })).scene
    );
}

#[test]
fn line_series_3() {
    let b = series(3, json!({}));
    assert_svg_snapshot!("line-series-3", &b.scene);
    assert_scene_snapshot("line-series-3", &b.scene);
    assert_svg_snapshot!(
        "line-series-3-dark",
        &series(3, json!({ "theme": "dark" })).scene
    );
}

#[test]
fn line_series_10() {
    assert_svg_snapshot!("line-series-10", &series(10, json!({})).scene);
    assert_svg_snapshot!(
        "line-series-10-dark",
        &series(10, json!({ "theme": "dark" })).scene
    );
}

#[test]
fn line_legend_forced() {
    assert_svg_snapshot!(
        "line-legend-forced",
        &series(1, json!({ "legend": true })).scene
    );
}

#[test]
fn line_legend_off() {
    assert_svg_snapshot!(
        "line-legend-off",
        &series(3, json!({ "legend": false })).scene
    );
}

#[test]
fn line_legend_wrap() {
    let size = Size { w: 320.0, h: 240.0 };
    let b = build_at(spec(10, json!({}), &[]), data(10, &[]), size);
    let mut ys: Vec<f32> = b.layout.legend_items.iter().map(|r| r.y).collect();
    ys.dedup();
    assert!(ys.len() >= 2, "legend did not wrap: {ys:?}");
    assert_svg_snapshot!("line-legend-wrap", &b.scene);
}

#[test]
fn line_markers() {
    let b = markers_gaps();
    assert_svg_snapshot!("line-markers", &b.scene);
    assert_scene_snapshot("line-markers", &b.scene);
}

#[test]
fn line_markers_per_series() {
    let b = build_at(
        spec(3, json!({}), &[(1, json!({ "markers": true }))]),
        data(3, &[]),
        SIZE,
    );
    assert_svg_snapshot!("line-markers-per-series", &b.scene);
}

#[test]
fn line_color_override() {
    let b = build_at(
        spec(3, json!({}), &[(1, json!({ "color": "#7F3FBF80" }))]),
        data(3, &[]),
        SIZE,
    );
    assert_svg_snapshot!("line-color-override", &b.scene);
}

#[test]
fn paths_come_before_points_and_no_point_is_doubled() {
    let scene = markers_gaps().scene;
    let first_point = scene
        .marks
        .iter()
        .position(|m| matches!(m, Mark::Point { hit: Some(_), .. }))
        .unwrap();
    let last_path = scene
        .marks
        .iter()
        .rposition(|m| matches!(m, Mark::Path { .. }))
        .unwrap();
    assert!(last_path < first_point);

    // Plot points only: the legend's marker dots carry no hit.
    let mut hits: Vec<(u32, u32)> = scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Point { hit: Some(h), .. } => Some((h.series, h.index)),
            _ => None,
        })
        .collect();
    // s1 has 14 finite points (6 missing of 20), s2 and s3 all 20.
    assert_eq!(hits.len(), 14 + 20 + 20);
    hits.sort_unstable();
    hits.dedup();
    assert_eq!(hits.len(), 14 + 20 + 20);
}

#[test]
fn legend_is_drawn_after_the_grid_and_before_the_series() {
    let scene = series(3, json!({})).scene;
    let at = |f: fn(&Mark) -> bool| scene.marks.iter().position(f).unwrap();
    let legend_line = at(
        |m| matches!(m, Mark::Line { stroke, .. } if stroke.cap == wasmchart_core::scene::Cap::Butt && !stroke.snap),
    );
    let first_path = at(|m| matches!(m, Mark::Path { .. }));
    let first_snapped = at(|m| matches!(m, Mark::Line { stroke, .. } if stroke.snap));
    assert!(first_snapped < legend_line && legend_line < first_path);
}

#[test]
fn series_colours_reach_paths_and_swatches() {
    let svg = render_svg(&series(10, json!({})).scene, &SvgOptions::default());
    // The SVG writer lower-cases hex colours; series 8 reuses palette[0].
    let paths: Vec<&str> = svg.lines().filter(|l| l.starts_with("<path")).collect();
    assert_eq!(paths.len(), 10);
    let colour = |l: &str| l.split("stroke=\"").nth(1).unwrap()[..7].to_string();
    assert_eq!(colour(paths[0]), "#0072b2");
    assert_eq!(colour(paths[7]), "#0072b2");
    assert_eq!(colour(paths[9]), "#009e73");
}
