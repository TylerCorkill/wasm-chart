//! Hit-test speed on 100,000 indexed marks (D17): 10 paths x 4,000 vertices, 30,000 points
//! and 30,000 rects in 2000x1000 CSS px, from the shared generator (seed 42).
//! Run through `scripts/perf/hit-test.sh`; not part of CI.

#[path = "../tests/common/gen.rs"]
mod rng;

use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
use wasmchart_core::scene::HitIndex;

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

criterion_group!(benches, bench);
criterion_main!(benches);
