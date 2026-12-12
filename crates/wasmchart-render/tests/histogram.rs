//! Snapshots of the histogram chart (WART-34, X16) built through the generic pipeline, with the
//! X11 fixtures: 640x400, `FixedMetrics`, generator seeded 42.
#![cfg(feature = "testing")]

#[path = "../../wasmchart-core/tests/common/gen.rs"]
mod rng;

use serde_json::{Value, json};
use wasmchart_core::charts::histogram::Histogram;
use wasmchart_core::charts::{Built, build_in_zone};
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::scale::ContinuousScale;
use wasmchart_core::scene::{Mark, Rect, Scene, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_render::testing::__insta::Settings;
use wasmchart_render::{SvgOptions, assert_svg_snapshot, render_svg};

const SIZE: Size = Size { w: 640.0, h: 400.0 };

/// `normal1000`: 1000 `normal()` draws from a seed-42 generator.
fn normal1000() -> Vec<f64> {
    let mut g = rng::Gen::new(42);
    (0..1000).map(|_| g.normal()).collect()
}

fn build(values: Vec<f64>, extra: Value) -> Built<Histogram> {
    let data =
        DataSet::from_columns("d", vec![("values".to_string(), Column::F64(values))]).unwrap();
    let mut spec = json!({ "type": "histogram", "data": { "$data": 0 } });
    spec.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    build_in_zone::<Histogram>(spec, vec![data], SIZE, &FixedMetrics, |_| 0.0)
        .unwrap_or_else(|e| panic!("build failed: {e}"))
}

fn count20(normalize: Option<&str>) -> Built<Histogram> {
    let mut extra = json!({ "bins": { "count": 20 } });
    if let Some(n) = normalize {
        extra["y"] = json!({ "normalize": n });
    }
    build(normal1000(), extra)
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

fn rects(scene: &Scene) -> Vec<Rect> {
    scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Rect { rect, .. } => Some(*rect),
            _ => None,
        })
        .collect()
}

fn svg(b: &Built<Histogram>) -> String {
    render_svg(&b.scene, &SvgOptions::default())
}

#[test]
fn histogram_default() {
    assert_svg_snapshot!("histogram-default", &build(normal1000(), json!({})).scene);
}

#[test]
fn histogram_count() {
    let b = count20(None);
    assert_svg_snapshot!("histogram-count", &b.scene);
    assert_scene_snapshot("histogram-count", &b.scene);
}

#[test]
fn histogram_density() {
    assert_svg_snapshot!("histogram-density", &count20(Some("density")).scene);
}

#[test]
fn histogram_percent() {
    let b = count20(Some("percent"));
    assert_svg_snapshot!("histogram-percent", &b.scene);
    assert_scene_snapshot("histogram-percent", &b.scene);
}

#[test]
fn histogram_thresholds() {
    let b = build(
        normal1000(),
        json!({ "bins": { "thresholds": [-3, -1, -0.5, 0, 0.5, 1, 3] } }),
    );
    assert_svg_snapshot!("histogram-thresholds", &b.scene);
    assert_scene_snapshot("histogram-thresholds", &b.scene);
}

#[test]
fn histogram_narrow_bins() {
    let b = build(normal1000(), json!({ "bins": { "count": 400 } }));
    assert_svg_snapshot!("histogram-narrow-bins", &b.scene);
    let rs = rects(&b.scene);
    assert!(rs.len() > 50);
    assert!(rs.iter().all(|r| r.w < 2.0));
    // No gap: a neighbour starts where the previous bar ends.
    for w in rs.windows(2) {
        let gap = w[1].x - (w[0].x + w[0].w);
        assert!(gap >= -1e-3, "{gap}");
    }
}

#[test]
fn histogram_empty() {
    let b = build(Vec::new(), json!({}));
    assert_svg_snapshot!("histogram-empty", &b.scene);
    assert!(rects(&b.scene).is_empty());
}

#[test]
fn histogram_all_equal() {
    let b = build(vec![3.0; 5], json!({}));
    assert_svg_snapshot!("histogram-all-equal", &b.scene);
    assert_eq!(b.derived.binned.edges[0], 2.5);
    assert_eq!(*b.derived.binned.edges.last().unwrap(), 3.5);
}

#[test]
fn histogram_with_nan() {
    let mut v = normal1000();
    for i in 0..10 {
        v[i * 100] = f64::NAN;
    }
    let b = build(v, json!({}));
    assert_svg_snapshot!("histogram-with-nan", &b.scene);
    let codes: Vec<_> = b.warnings.iter().map(|w| w.code).collect();
    assert_eq!(codes, ["W020"]);
}

#[test]
fn histogram_count_dark() {
    let b = build(
        normal1000(),
        json!({ "bins": { "count": 20 }, "theme": "dark" }),
    );
    assert_svg_snapshot!("histogram-count-dark", &b.scene);
}

#[test]
fn count_scene_has_one_px_gaps_and_exact_domain() {
    let b = count20(None);
    let rs = rects(&b.scene);
    let edges = &b.derived.binned.edges;
    // normal1000 fills every one of the 20 bins' neighbours in the middle: adjacent bars sit 1 px apart.
    let mut checked = 0;
    for w in rs.windows(2) {
        let gap = f64::from(w[1].x) - f64::from(w[0].x + w[0].w);
        if gap < 1.5 {
            assert!((gap - 1.0).abs() < 1e-4, "{gap}");
            checked += 1;
        }
    }
    assert!(checked > 10, "{checked}");
    assert_eq!(b.x.domain(), [edges[0], edges[edges.len() - 1]]);
    let k = b.derived.values.iter().position(|v| *v > 0.0).unwrap();
    assert!((f64::from(rs[0].x) - (b.x.map(edges[k]) + 0.5)).abs() < 1e-4);
}

#[test]
fn bars_are_palette_0_and_start_at_zero() {
    let b = count20(None);
    assert!(svg(&b).contains("fill=\"#0072b2\""));
    let y0 = b.y.map(0.0) as f32;
    for r in rects(&b.scene) {
        assert!((r.y + r.h - y0).abs() < 1e-3);
    }
}

#[test]
fn percent_tick_labels_end_in_percent() {
    let texts: Vec<String> = count20(Some("percent"))
        .scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Text { text, .. } => Some(text.clone()),
            _ => None,
        })
        .collect();
    assert!(texts.iter().any(|t| t.ends_with('%')), "{texts:?}");
}
