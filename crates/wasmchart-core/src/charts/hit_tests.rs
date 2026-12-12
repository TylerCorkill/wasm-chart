//! Hit rules of the line and histogram charts (WART-38).

use serde_json::{Value, json};

use super::histogram::Histogram;
use super::hit::{HitResult, LineHit};
use super::line::{Line, nearest_x, transform};
use super::{Built, BuiltChart, build_in_zone};
use crate::data::{Column, DataSet};
use crate::scale::LinearScale;
use crate::scene::{Pt, Size};
use crate::spec::{LineSpec, parse_value};
use crate::text::FixedMetrics;

const SIZE: Size = Size { w: 640.0, h: 400.0 };
const NAN: f64 = f64::NAN;

fn xy(x: &[f64], y: &[f64]) -> DataSet {
    DataSet::from_columns(
        "d",
        vec![
            ("x".to_string(), Column::F64(x.to_vec())),
            ("y".to_string(), Column::F64(y.to_vec())),
        ],
    )
    .unwrap()
}

fn line(data: Vec<DataSet>, extra: Value) -> Built<Line> {
    let series: Vec<Value> = (0..data.len())
        .map(|i| json!({ "id": format!("s{i}"), "data": { "$data": i } }))
        .collect();
    let mut spec = json!({
        "type": "line", "x": { "field": "x" }, "y": { "field": "y" }, "series": series,
    });
    spec.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    build_in_zone::<Line>(spec, data, SIZE, &FixedMetrics, |_| 0.0).unwrap()
}

/// The pointer at data `(x, y)`.
fn at<K: super::ChartKind>(b: &Built<K>, x: f64, y: f64) -> Pt {
    Pt {
        x: b.x.map(x) as f32,
        y: b.y.map(y) as f32,
    }
}

fn line_hit(b: &Built<Line>, p: Pt) -> Option<LineHit> {
    match b.hit(p) {
        Some(HitResult::Line(h)) => Some(h),
        None => None,
        other => panic!("not a line hit: {other:?}"),
    }
}

fn grid() -> Vec<f64> {
    (0..10).map(f64::from).collect()
}

#[test]
fn shared_grid_gives_one_item_per_series_in_order() {
    let x = grid();
    let ys: Vec<Vec<f64>> = (0..3)
        .map(|s| x.iter().map(|v| v * f64::from(s + 1)).collect())
        .collect();
    let b = line(ys.iter().map(|y| xy(&x, y)).collect(), json!({}));
    let h = line_hit(&b, at(&b, 4.0, 4.0)).unwrap();
    assert_eq!(h.items.len(), 3);
    assert!(!h.x_is_time);
    for (k, it) in h.items.iter().enumerate() {
        assert_eq!((it.series_index as usize, it.index, it.x), (k, 4, 4.0));
        assert_eq!(it.y, 4.0 * (k + 1) as f64);
    }
    // The pointer's y is nearest the first series' vertex.
    assert_eq!(h.primary, 0);
    let h = line_hit(&b, at(&b, 4.0, 11.0)).unwrap();
    assert_eq!(h.primary, 2);
    let h = line_hit(&b, at(&b, 4.0, 8.2)).unwrap();
    assert_eq!(h.primary, 1);
    assert!(h.items[1].color.starts_with('#'));
}

#[test]
fn nearest_x_has_no_distance_cap() {
    let b = line(vec![xy(&[0.0, 9.0], &[0.0, 9.0])], json!({}));
    let h = line_hit(&b, at(&b, 3.0, 5.0)).unwrap();
    assert_eq!(h.items[0].index, 0);
    let h = line_hit(&b, at(&b, 6.0, 5.0)).unwrap();
    assert_eq!(h.items[0].index, 1);
}

#[test]
fn the_tie_goes_to_the_lower_x() {
    let spec: LineSpec = parse_value(
        json!({
            "type": "line", "x": { "field": "x" }, "y": { "field": "y" },
            "series": [{ "id": "a", "data": { "$data": 0 } }],
        }),
        &[xy(&[4.0, 6.0], &[0.0, 0.0])],
    )
    .unwrap();
    let d = transform(&spec, &[xy(&[4.0, 6.0], &[0.0, 0.0])])
        .unwrap()
        .derived;
    let scale = LinearScale::new([0.0, 10.0], [0.0, 100.0]).unwrap();
    assert_eq!(nearest_x(&d.series[0], &scale, 50.0), Some(4.0));
    assert_eq!(nearest_x(&d.series[0], &scale, 50.5), Some(6.0));
    assert_eq!(nearest_x(&d.series[0], &scale, -30.0), Some(4.0));
    assert_eq!(nearest_x(&d.series[0], &scale, 300.0), Some(6.0));
}

#[test]
fn unequal_grids_may_give_one_item() {
    let b = line(
        vec![
            xy(&[0.0, 10.0, 20.0], &[0.0, 1.0, 2.0]),
            xy(&[5.0, 15.0], &[3.0, 4.0]),
        ],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 5.2, 1.0)).unwrap();
    assert_eq!(h.items.len(), 1);
    assert_eq!((h.items[0].series_index, h.items[0].x), (1, 5.0));
    let h = line_hit(&b, at(&b, 0.2, 1.0)).unwrap();
    assert_eq!(h.items.len(), 1);
    assert_eq!(h.items[0].series_index, 0);
    assert_eq!(h.primary, 0);
}

#[test]
fn missing_points_are_never_hit() {
    let x = grid();
    let mut y: Vec<f64> = x.iter().map(|v| v * 2.0).collect();
    y[5] = NAN;
    let b = line(vec![xy(&x, &y)], json!({}));
    for dx in [-0.4, 0.0, 0.4] {
        let h = line_hit(&b, at(&b, 5.0 + dx, 10.0)).unwrap();
        assert_ne!(h.items[0].index, 5);
        assert!(h.items[0].y.is_finite());
    }
    // A NaN x in an unsorted series is skipped too.
    let b = line(
        vec![xy(&[3.0, NAN, 1.0, 2.0], &[3.0, 9.0, 1.0, 2.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 2.4, 2.0)).unwrap();
    assert_eq!((h.items[0].index, h.items[0].x), (3, 2.0));
    // The first point of a run after a gap and an all-missing series.
    let b = line(
        vec![xy(&[0.0, 1.0], &[NAN, NAN]), xy(&[0.0, 1.0], &[1.0, 2.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 0.0, 1.0)).unwrap();
    assert_eq!(h.items.len(), 1);
    assert_eq!(h.items[0].series_index, 1);
}

#[test]
fn nothing_drawn_hits_nothing() {
    let b = line(vec![xy(&[0.0, 1.0], &[NAN, NAN])], json!({}));
    assert!(b.hit(at(&b, 0.5, 0.5)).is_none());
    let b = line(vec![], json!({}));
    assert!(b.hit(Pt { x: 100.0, y: 100.0 }).is_none());
}

#[test]
fn unsorted_x_reports_the_input_row() {
    let b = line(
        vec![xy(&[3.0, 1.0, 2.0, 0.0], &[30.0, 10.0, 20.0, 0.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 1.0, 10.0)).unwrap();
    assert_eq!(
        (h.items[0].index, h.items[0].x, h.items[0].y),
        (1, 1.0, 10.0)
    );
    let h = line_hit(&b, at(&b, 2.9, 29.0)).unwrap();
    assert_eq!(h.items[0].index, 0);
}

#[test]
fn duplicate_x_gives_one_item_with_the_lowest_source_index() {
    // Unsorted input: x = 2 is rows 3, 1, 2 (sorted stably: 3 sits before ... by row order).
    let b = line(
        vec![xy(&[5.0, 2.0, 2.0, 2.0, 0.0], &[5.0, 7.0, 8.0, 9.0, 0.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 2.0, 8.0)).unwrap();
    assert_eq!(h.items.len(), 1);
    assert_eq!((h.items[0].index, h.items[0].y), (1, 7.0));
    // Input order kept: the first of the equal x is drawn first.
    let b = line(
        vec![xy(&[0.0, 1.0, 1.0, 1.0], &[0.0, 5.0, 6.0, 7.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 1.0, 6.0)).unwrap();
    assert_eq!((h.items.len(), h.items[0].index), (1, 1));
    // The first point at that x may sit before a gap.
    let b = line(
        vec![xy(&[0.0, 1.0, 1.0, 2.0], &[0.0, 5.0, NAN, 9.0])],
        json!({}),
    );
    let h = line_hit(&b, at(&b, 1.0, 5.0)).unwrap();
    assert_eq!((h.items.len(), h.items[0].index), (1, 1));
    let b = line(vec![xy(&[1.0, 1.0, 1.0], &[NAN, 4.0, 5.0])], json!({}));
    let h = line_hit(&b, at(&b, 1.0, 5.0)).unwrap();
    assert_eq!(h.items[0].index, 1);
}

#[test]
fn outside_the_plot_rect_is_no_hit() {
    let b = line(vec![xy(&[0.0, 1.0], &[0.0, 1.0])], json!({}));
    let plot = b.layout.plot;
    assert!(
        b.hit(Pt {
            x: plot.x - 1.0,
            y: plot.y + 5.0
        })
        .is_none()
    );
    assert!(
        b.hit(Pt {
            x: plot.x + 5.0,
            y: plot.y + plot.h + 1.0
        })
        .is_none()
    );
    assert!(
        b.hit(Pt {
            x: f32::NAN,
            y: plot.y + 5.0
        })
        .is_none()
    );
    assert!(
        b.hit(Pt {
            x: plot.x + 5.0,
            y: plot.y + 5.0
        })
        .is_some()
    );
}

#[test]
fn time_axes_say_so_and_format_like_their_ticks() {
    let t0 = 1_767_225_600_000.0;
    let times: Vec<f64> = (0..5)
        .map(|i| t0 + f64::from(i) * 6.0 * 3_600_000.0)
        .collect();
    let d = DataSet::from_columns(
        "d",
        vec![
            ("x".to_string(), Column::Time(times.clone())),
            ("y".to_string(), Column::F64(vec![1.0, 2.0, 3.0, 2.0, 1.0])),
        ],
    )
    .unwrap();
    let b = line(vec![d], json!({ "x": { "field": "x", "utc": true } }));
    let h = line_hit(&b, at(&b, times[2], 3.0)).unwrap();
    assert!(h.x_is_time);
    assert_eq!(b.format_x(times[2]), "12 PM");
    assert_eq!(b.format_x(times[0]), "2026");
    // Off a tick: the finest tick format.
    assert_eq!(b.format_x(times[2] + 3_600_000.0 * 2.0), "02 PM");
}

#[test]
fn numbers_keep_two_more_decimals_than_the_tick_step() {
    let b = line(vec![xy(&[0.0, 10.0], &[0.0, 100.0])], json!({}));
    assert_eq!(b.format_x(5.0), "5");
    assert_eq!(b.format_x(5.126), "5.13");
    assert_eq!(b.format_y(12.5), "12.5");
    assert_eq!(b.format_y(12_345.0), "12,345");
}

// --- histogram -------------------------------------------------------------------------------

fn hist(values: &[f64], extra: Value) -> Built<Histogram> {
    let data = vec![
        DataSet::from_columns(
            "d",
            vec![("values".to_string(), Column::F64(values.to_vec()))],
        )
        .unwrap(),
    ];
    let mut spec = json!({ "type": "histogram", "data": { "$data": 0 } });
    spec.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    build_in_zone::<Histogram>(spec, data, SIZE, &FixedMetrics, |_| 0.0).unwrap()
}

fn bin(b: &Built<Histogram>, x: f64) -> super::hit::BinItem {
    match b.hit(at(b, x, 0.0).with_y(b.layout.plot.y + 5.0)) {
        Some(HitResult::Histogram(h)) => {
            assert!(!h.x_is_time);
            assert_eq!(h.items.len(), 1);
            h.items[0].clone()
        }
        other => panic!("not a histogram hit: {other:?}"),
    }
}

trait WithY {
    fn with_y(self, y: f32) -> Self;
}

impl WithY for Pt {
    fn with_y(self, y: f32) -> Pt {
        Pt { x: self.x, y }
    }
}

#[test]
fn bins_are_half_open_and_the_last_is_closed() {
    let b = hist(
        &[1.0, 12.0, 14.0, 16.0, 25.0, 30.0],
        json!({ "bins": { "thresholds": [0.0, 10.0, 20.0, 30.0] } }),
    );
    let it = bin(&b, 15.0);
    assert_eq!((it.index, it.x0, it.x1, it.count), (1, 10.0, 20.0, 3.0));
    // Either side of an edge: the bin the x belongs to; the gap between bars is the right bin's.
    assert_eq!(bin(&b, 9.99).index, 0);
    assert_eq!(bin(&b, 10.01).index, 1);
    assert_eq!(bin(&b, 20.01).index, 2);
    assert_eq!(bin(&b, 0.01).index, 0);
    // The last edge is inside the last bin.
    let last = bin(&b, 30.0);
    assert_eq!((last.index, last.x1, last.count), (2, 30.0, 2.0));
    assert_eq!(last.value, 2.0);
}

#[test]
fn empty_bins_hit_with_their_baseline() {
    let b = hist(
        &[1.0, 2.0, 25.0],
        json!({ "bins": { "thresholds": [0.0, 10.0, 20.0, 30.0] } }),
    );
    let it = bin(&b, 15.0);
    assert_eq!((it.index, it.count, it.value), (1, 0.0, 0.0));
    assert_eq!(it.py, b.y.map(0.0));
    assert_eq!(it.px, (b.x.map(10.0) + b.x.map(20.0)) / 2.0);
}

#[test]
fn value_is_the_normalised_y() {
    let b = hist(
        &[1.0, 2.0, 3.0, 25.0],
        json!({ "bins": { "thresholds": [0.0, 10.0, 30.0] }, "y": { "normalize": "percent" } }),
    );
    assert_eq!(bin(&b, 5.0).value, 75.0);
    assert_eq!(b.format_y(75.0), "75%");
    let b = hist(&[1.0, 2.0, 3.0], json!({ "bins": { "count": 2 } }));
    assert_eq!(b.format_y(2.0), "2");
}

#[test]
fn histogram_outside_the_plot_is_no_hit() {
    let b = hist(&[1.0, 2.0], json!({}));
    assert!(b.hit(Pt { x: 0.0, y: 0.0 }).is_none());
}
