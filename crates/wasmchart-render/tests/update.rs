//! Snapshot of a line chart after `update({ y: { scale: 'log' } })` (WART-36, X16): the browser
//! spec compares the test hook's `svg()` with `tests/snapshots/update_log_scale.snap.svg`.
//! X11 fixtures: 640x400, `FixedMetrics`, two series from one seed-42 generator.
#![cfg(feature = "testing")]

#[path = "../../wasmchart-core/tests/common/gen.rs"]
mod rng;

use serde_json::{Value, json};
use wasmchart_core::charts::line::Line;
use wasmchart_core::charts::{BuiltChart, build_in_zone, stage};
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::scene::Size;
use wasmchart_core::text::FixedMetrics;
use wasmchart_render::{SvgOptions, assert_svg_snapshot, render_svg};

const SIZE: Size = Size { w: 640.0, h: 400.0 };

/// Series `a` and `b`: `t` = 0..99, `ms` = `walk(100)` from one seed-42 generator (the browser
/// spec builds the same with `tests/fixtures/gen.ts`).
fn data() -> Vec<DataSet> {
    let mut g = rng::Gen::new(42);
    (0..2)
        .map(|_| {
            let t = Column::F64((0..100).map(f64::from).collect());
            DataSet::from_columns(
                "d",
                vec![
                    ("t".to_string(), t),
                    ("ms".to_string(), Column::F64(g.walk(100))),
                ],
            )
            .unwrap()
        })
        .collect()
}

fn spec(scale: Option<&str>) -> Value {
    let mut y = json!({ "field": "ms" });
    if let Some(s) = scale {
        y["scale"] = json!(s);
    }
    json!({
        "type": "line",
        "x": { "field": "t" },
        "y": y,
        "series": [
            { "id": "a", "data": { "$data": 0 } },
            { "id": "b", "data": { "$data": 1 } },
        ],
    })
}

fn build(scale: Option<&str>) -> wasmchart_core::charts::Built<Line> {
    build_in_zone::<Line>(spec(scale), data(), SIZE, &FixedMetrics, |_| 0.0).unwrap()
}

#[test]
fn update_log_scale() {
    assert_svg_snapshot!("update_log_scale", &build(Some("log")).scene);
}

/// What `update({ y: { scale: 'log' } })` does: re-enter at stage 5 (scales). It draws what a
/// fresh log chart draws.
#[test]
fn re_entering_at_the_scales_equals_a_fresh_log_chart() {
    let mut b = build(None);
    b.reenter(
        spec(Some("log")),
        data(),
        stage::SCALES,
        SIZE,
        &FixedMetrics,
    )
    .unwrap();
    let fresh = build(Some("log"));
    assert_eq!(
        render_svg(&b.scene, &SvgOptions::default()),
        render_svg(&fresh.scene, &SvgOptions::default())
    );
}
