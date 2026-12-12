//! Scale behaviour against d3 fixtures (`tests/fixtures/scale/*.json`, made by
//! `scripts/gen-scale-fixtures.mjs`), tick bounds, edge cases and round trips.

use std::path::PathBuf;

use serde::Deserialize;
use wasmchart_core::scale::{ContinuousScale, LinearScale, LogScale, ScaleError};

#[derive(Deserialize)]
struct Case {
    domain: [f64; 2],
    range: [f64; 2],
    count: usize,
    values: Vec<f64>,
    labels: Vec<String>,
    nice: [f64; 2],
}

fn load(name: &str) -> Vec<Case> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scale")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path:?}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path:?}: {e}"))
}

/// `|a-b| <= 1e-12 * max(|a|,|b|)`, exact when either is 0.
fn close(a: f64, b: f64) -> bool {
    if a == 0.0 || b == 0.0 {
        a == b
    } else {
        (a - b).abs() <= 1e-12 * a.abs().max(b.abs())
    }
}

fn check<S: ContinuousScale>(s: &S, c: &Case, what: &str) {
    let tag = format!("{what} {:?} count {}", c.domain, c.count);
    let ticks = s.ticks(c.count);
    assert_eq!(c.values.len(), c.labels.len(), "{tag}: fixture shape");
    assert_eq!(ticks.len(), c.values.len(), "{tag}: tick count");
    for (t, (v, l)) in ticks.iter().zip(c.values.iter().zip(&c.labels)) {
        assert!(close(t.value, *v), "{tag}: value {} vs {v}", t.value);
        assert_eq!(&t.label, l, "{tag}: label of {v}");
    }
    let nice = s.nice(c.count).domain();
    assert!(
        close(nice[0], c.nice[0]) && close(nice[1], c.nice[1]),
        "{tag}: nice {nice:?} vs {:?}",
        c.nice
    );
}

#[test]
fn linear_matches_d3_fixtures() {
    let cases = load("linear.json");
    assert!(cases.len() >= 20);
    for c in &cases {
        let s = LinearScale::new(c.domain, c.range).unwrap();
        check(&s, c, "linear");
    }
}

#[test]
fn log_matches_d3_fixtures() {
    let cases = load("log.json");
    assert!(cases.len() >= 10);
    for c in &cases {
        let s = LogScale::new(c.domain, c.range).unwrap();
        check(&s, c, "log");
    }
}

#[test]
fn ticks_are_ascending_inside_the_domain() {
    for c in load("linear.json").iter().chain(&load("log.json")) {
        let (lo, hi) = (c.domain[0].min(c.domain[1]), c.domain[0].max(c.domain[1]));
        assert!(c.values.windows(2).all(|w| w[0] <= w[1]));
        assert!(c.values.iter().all(|v| *v >= lo && *v <= hi));
    }
}

#[test]
fn wide_domains_stay_within_the_tick_bound() {
    let lin = LinearScale::new([1e-12, 1e15], [0.0, 500.0]).unwrap();
    let log = LogScale::new([1e-300, 1e300], [0.0, 500.0]).unwrap();
    for count in [1usize, 5, 10] {
        assert!(lin.ticks(count).len() <= count * 2, "linear count {count}");
        assert!(log.ticks(count).len() <= count * 2, "log count {count}");
    }
}

#[test]
fn zero_count_and_degenerate_domains() {
    let lin = LinearScale::new([0.0, 10.0], [0.0, 100.0]).unwrap();
    let log = LogScale::new([1.0, 10.0], [0.0, 100.0]).unwrap();
    assert!(lin.ticks(0).is_empty());
    assert!(log.ticks(0).is_empty());

    let d = LinearScale::new([5.0, 5.0], [0.0, 100.0]).unwrap();
    assert_eq!(d.map(5.0), 50.0);
    assert_eq!(d.invert(30.0), 5.0);
    let t = d.ticks(5);
    assert_eq!((t.len(), t[0].value, t[0].label.as_str()), (1, 5.0, "5"));
    let t = LinearScale::new([0.123, 0.123], [0.0, 1.0])
        .unwrap()
        .ticks(5);
    assert_eq!(t[0].label, "0.123");
    assert_eq!(d.nice(5).domain(), [4.4, 5.6]);
    assert_eq!(
        LinearScale::new([0.0, 0.0], [0.0, 1.0])
            .unwrap()
            .nice(5)
            .domain(),
        [-1.0, 1.0]
    );
}

#[test]
fn log_nice_on_degenerate_domains() {
    let nice = |v: f64| LogScale::new([v, v], [0.0, 1.0]).unwrap().nice(10).domain();
    assert_eq!(nice(100.0), [10.0, 1000.0]);
    assert_eq!(nice(5.0), [1.0, 10.0]);
}

#[test]
fn nice_keeps_orientation_and_ticks_stay_ascending() {
    let lin = LinearScale::new([9.2, 0.3], [400.0, 0.0]).unwrap().nice(5);
    assert_eq!(lin.domain(), [10.0, 0.0]);
    assert_eq!(lin.range(), [400.0, 0.0]);
    let ticks = lin.ticks(5);
    assert!(ticks.windows(2).all(|w| w[0].value < w[1].value));
    let log = LogScale::new([700.0, 3.0], [0.0, 1.0]).unwrap().nice(5);
    assert_eq!(log.domain(), [1000.0, 1.0]);
}

#[test]
fn constructor_errors() {
    assert_eq!(
        LogScale::new([0.0, 10.0], [0.0, 1.0]),
        Err(ScaleError::NonPositiveLogDomain)
    );
    assert_eq!(
        LogScale::new([-1.0, 10.0], [0.0, 1.0]),
        Err(ScaleError::NonPositiveLogDomain)
    );
    assert_eq!(
        LinearScale::new([f64::NAN, 1.0], [0.0, 1.0]),
        Err(ScaleError::NonFiniteDomain)
    );
    assert_eq!(
        LinearScale::new([0.0, f64::INFINITY], [0.0, 1.0]),
        Err(ScaleError::NonFiniteDomain)
    );
    assert_eq!(
        LogScale::new([f64::NAN, -1.0], [0.0, 1.0]),
        Err(ScaleError::NonFiniteDomain)
    );
}

#[test]
fn map_edge_cases() {
    let lin = LinearScale::new([0.0, 10.0], [0.0, 100.0]).unwrap();
    assert!(lin.map(f64::NAN).is_nan());
    assert_eq!(lin.map(20.0), 200.0); // extrapolates, no clamp
    let log = LogScale::new([1.0, 100.0], [0.0, 200.0]).unwrap();
    assert!(log.map(0.0).is_nan());
    assert!(log.map(-5.0).is_nan());
    assert!(log.map(f64::NAN).is_nan());
    assert!((log.map(10.0) - 100.0).abs() < 1e-9);
    assert!((log.map(1000.0) - 300.0).abs() < 1e-9);
    let flat = LogScale::new([10.0, 10.0], [0.0, 100.0]).unwrap();
    assert_eq!(flat.map(10.0), 50.0);
    assert_eq!(flat.invert(1.0), 10.0);
}

/// 1,000 evenly spaced pixels spanning the range +-10%, deterministic.
fn sweep(range: [f64; 2]) -> impl Iterator<Item = f64> {
    let span = range[1] - range[0];
    let (from, to) = (range[0] - 0.1 * span, range[1] + 0.1 * span);
    (0..1000).map(move |i| from + (to - from) * f64::from(i) / 999.0)
}

#[test]
fn map_invert_round_trips_on_fixture_domains() {
    let lin_cases = load("linear.json");
    let log_cases = load("log.json");
    let mut checked = 0;
    for c in lin_cases.iter().filter(|c| c.domain[0] != c.domain[1]) {
        let s = LinearScale::new(c.domain, c.range).unwrap();
        for px in sweep(c.range) {
            let back = s.map(s.invert(px));
            assert!(
                (back - px).abs() < 1e-9,
                "linear {:?}: {px} -> {back}",
                c.domain
            );
        }
        checked += 1;
    }
    for c in log_cases.iter().filter(|c| c.domain[0] != c.domain[1]) {
        let s = LogScale::new(c.domain, c.range).unwrap();
        for px in sweep(c.range) {
            let back = s.map(s.invert(px));
            assert!(
                (back - px).abs() < 1e-9,
                "log {:?}: {px} -> {back}",
                c.domain
            );
        }
        checked += 1;
    }
    assert!(checked >= 30);
}
