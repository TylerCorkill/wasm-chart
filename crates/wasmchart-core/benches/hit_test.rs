//! Hit-test speed on 100,000 indexed marks (D17): 10 paths x 4,000 vertices, 30,000 points
//! and 30,000 rects in 2000x1000 CSS px, from the shared generator (seed 42).
//! Run through `scripts/perf/hit-test.sh`; not part of CI.

#[path = "../tests/common/gen.rs"]
mod rng;

use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
use serde_json::json;
use wasmchart_core::charts::histogram::Histogram;
use wasmchart_core::charts::line::Line;
use wasmchart_core::charts::{BuiltChart, build_in_zone};
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::scene::{HitIndex, Pt, Size};
use wasmchart_core::text::FixedMetrics;

fn bench(c: &mut Criterion) {
    let (w, h) = (2000.0, 1000.0);
    let mut g = rng::Gen::new(42);
    let scene = rng::mix(&mut g, 10, 4000, 30_000, 30_000, w, h);
    let qs = rng::queries(&mut g, 1000, w, h);
    let idx = HitIndex::build(&scene);

    let mut group = c.benchmark_group("hit_test");
    let mut i = 0;
    group.bench_function("nearest", |b| {
        b.iter(|| {
            i = (i + 1) % qs.len();
            black_box(idx.nearest(black_box(qs[i]), 20.0))
        })
    });
    group.bench_function("inside", |b| {
        b.iter(|| {
            i = (i + 1) % qs.len();
            black_box(idx.inside(black_box(qs[i])))
        })
    });
    group.finish();
}

/// WART-38: the chart-level hit rules, `BuiltChart::hit` on a built 640x400 chart.
fn charts(c: &mut Criterion) {
    let size = Size { w: 640.0, h: 400.0 };
    let mut g = rng::Gen::new(42);

    // Line: 10 series x 10,000 points.
    let n = 10_000;
    let x: Vec<f64> = (0..n).map(f64::from).collect();
    let data: Vec<DataSet> = (0..10)
        .map(|_| {
            DataSet::from_columns(
                "d",
                vec![
                    ("x".to_string(), Column::F64(x.clone())),
                    ("y".to_string(), Column::F64(g.walk(n as usize))),
                ],
            )
            .unwrap()
        })
        .collect();
    let series: Vec<_> = (0..10)
        .map(|i| json!({ "id": format!("s{i}"), "data": { "$data": i } }))
        .collect();
    let spec = json!({
        "type": "line", "x": { "field": "x" }, "y": { "field": "y" }, "series": series,
    });
    let line = build_in_zone::<Line>(spec, data, size, &FixedMetrics, |_| 0.0).unwrap();

    // Histogram: 1,000 bins over 100,000 values.
    let values: Vec<f64> = (0..100_000).map(|_| g.normal()).collect();
    let data = vec![
        DataSet::from_columns("d", vec![("values".to_string(), Column::F64(values))]).unwrap(),
    ];
    let spec = json!({ "type": "histogram", "data": { "$data": 0 }, "bins": { "count": 1000 } });
    let hist = build_in_zone::<Histogram>(spec, data, size, &FixedMetrics, |_| 0.0).unwrap();

    let plot = line.layout.plot;
    let qs: Vec<Pt> = (0..1000)
        .map(|_| Pt {
            x: g.range(f64::from(plot.x), f64::from(plot.x + plot.w)) as f32,
            y: g.range(f64::from(plot.y), f64::from(plot.y + plot.h)) as f32,
        })
        .collect();

    let mut group = c.benchmark_group("hit_test_chart");
    let mut i = 0;
    group.bench_function("line_10x10k", |b| {
        b.iter(|| {
            i = (i + 1) % qs.len();
            black_box(line.hit(black_box(qs[i])))
        })
    });
    group.bench_function("histogram_1000_bins", |b| {
        b.iter(|| {
            i = (i + 1) % qs.len();
            black_box(hist.hit(black_box(qs[i])))
        })
    });
    group.finish();
}

criterion_group!(benches, bench, charts);
criterion_main!(benches);
