//! Re-entering a built chart at a pipeline stage (WART-36): the result equals a fresh build,
//! and the stages before the entry keep their results.

use serde_json::{Value, json};

use super::histogram::Histogram;
use super::line::Line;
use super::{Built, BuiltChart, ChartError, build_in_zone, stage};
use crate::data::{Column, DataSet};
use crate::scene::Size;
use crate::text::FixedMetrics;

const SIZE: Size = Size { w: 640.0, h: 400.0 };

fn data(values: &[f64]) -> Vec<DataSet> {
    vec![
        DataSet::from_columns(
            "data",
            vec![("values".to_string(), Column::F64(values.to_vec()))],
        )
        .unwrap(),
    ]
}

fn spec(extra: Value) -> Value {
    let mut s = json!({ "type": "histogram", "data": { "$data": 0 }, "bins": { "count": 4 } });
    s.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    s
}

fn build(values: &[f64], extra: Value) -> Built<Histogram> {
    build_in_zone::<Histogram>(spec(extra), data(values), SIZE, &FixedMetrics, |_| 0.0).unwrap()
}

#[test]
fn stage_3_with_new_values_gives_the_new_bin_counts() {
    let mut b = build(&[0.0, 1.0, 2.0, 3.0, 4.0], json!({}));
    let before = b.derived.binned.counts.clone();
    let new = [0.0, 0.5, 0.6, 0.7, 4.0, 4.0];
    let ran = b
        .reenter(
            spec(json!({})),
            data(&new),
            stage::INGEST,
            SIZE,
            &FixedMetrics,
        )
        .unwrap();
    assert!(ran.transform && ran.layout && ran.marks);
    assert_ne!(b.derived.binned.counts, before);
    let fresh = build(&new, json!({}));
    assert_eq!(b.derived.binned.counts, fresh.derived.binned.counts);
    assert_eq!(b.scene.to_json(), fresh.scene.to_json());
}

#[test]
fn stage_6_keeps_the_derived_data_and_matches_a_fresh_build() {
    let values = [0.0, 1.0, 2.0, 3.0, 4.0];
    let mut b = build(&values, json!({}));
    let titled = json!({ "title": "x" });
    let ran = b
        .reenter(
            spec(titled.clone()),
            data(&values),
            stage::LAYOUT,
            SIZE,
            &FixedMetrics,
        )
        .unwrap();
    assert!(!ran.transform && ran.layout && ran.marks);
    assert_eq!(b.scene.to_json(), build(&values, titled).scene.to_json());
}

#[test]
fn stage_7_keeps_layout_and_scales() {
    let values = [0.0, 1.0, 2.0, 3.0, 4.0];
    let mut b = build(&values, json!({}));
    let ran = b
        .reenter(
            spec(json!({})),
            data(&values),
            stage::MARKS,
            SIZE,
            &FixedMetrics,
        )
        .unwrap();
    assert!(!ran.transform && !ran.layout && ran.marks);
    assert_eq!(b.scene.to_json(), build(&values, json!({})).scene.to_json());
}

#[test]
fn an_invalid_spec_changes_nothing() {
    let values = [0.0, 1.0, 2.0, 3.0, 4.0];
    let mut b = build(&values, json!({}));
    let before = b.scene.to_json();
    let err = b
        .reenter(
            spec(json!({ "bins": { "count": -1 } })),
            data(&values),
            stage::VALIDATE,
            SIZE,
            &FixedMetrics,
        )
        .unwrap_err();
    assert!(matches!(err, ChartError::Spec(_)));
    assert_eq!(b.scene.to_json(), before);
}

fn line_data() -> Vec<DataSet> {
    let y = vec![1.0, 0.0, 10.0, 100.0, 1000.0];
    let x = (0..5).map(f64::from).collect();
    vec![
        DataSet::from_columns(
            "d",
            vec![
                ("x".to_string(), Column::F64(x)),
                ("y".to_string(), Column::F64(y)),
            ],
        )
        .unwrap(),
    ]
}

fn line_spec(scale: &str) -> Value {
    json!({
        "type": "line",
        "x": { "field": "x" },
        "y": { "field": "y", "scale": scale },
        "series": [{ "id": "a", "data": { "$data": 0 } }],
    })
}

/// A line chart's `transform` splits runs at non-positive values on a log axis, so a change at
/// stage 5 (the y scale) must still give the same scene as a fresh build and the W010 warning.
#[test]
fn line_stage_5_log_scale_equals_a_fresh_log_build() {
    let mut b = build_in_zone::<Line>(
        line_spec("linear"),
        line_data(),
        SIZE,
        &FixedMetrics,
        |_| 0.0,
    )
    .unwrap();
    assert!(b.warnings.is_empty());
    let ran = b
        .reenter(
            line_spec("log"),
            line_data(),
            stage::SCALES,
            SIZE,
            &FixedMetrics,
        )
        .unwrap();
    // Run again quietly inside `transform`, but not counted as a stage 4 entry.
    assert!(!ran.transform && ran.layout && ran.marks);
    let fresh =
        build_in_zone::<Line>(line_spec("log"), line_data(), SIZE, &FixedMetrics, |_| 0.0).unwrap();
    assert_eq!(b.scene.to_json(), fresh.scene.to_json());
    assert_eq!(b.warnings, fresh.warnings);
    assert_eq!(b.warnings.len(), 1);
}
