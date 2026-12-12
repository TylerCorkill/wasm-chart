//! Time scale against d3 fixtures (`tests/fixtures/scale/time-*.json`), in `Utc` and in
//! a New York zone built from `chrono-tz` (so the run does not depend on the machine's
//! `TZ`), plus edge cases. `time_local.rs` checks `NativeLocal` independently.

#[path = "common/time_cases.rs"]
mod cases;

use chrono::{Offset, TimeZone as _};
use wasmchart_core::scale::{ContinuousScale, FixedOffset, ScaleError, TimeScale, TimeZone, Utc};

/// New York from the IANA database in `chrono-tz`, tests only.
#[derive(Debug, Clone)]
struct FixedRules;

impl TimeZone for FixedRules {
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        let t = chrono::Utc
            .timestamp_millis_opt(utc_ms.floor() as i64)
            .unwrap();
        let off = chrono_tz::America::New_York
            .offset_from_utc_datetime(&t.naive_utc())
            .fix();
        f64::from(off.local_minus_utc()) * 1000.0
    }
}

const T0: f64 = 1_767_225_600_000.0; // 2026-01-01T00:00:00Z
const DAY: f64 = 86_400_000.0;

#[test]
fn utc_matches_d3_fixtures() {
    cases::check_all(&cases::load("time-utc.json"), &Utc);
}

#[test]
fn new_york_matches_d3_fixtures() {
    cases::check_all(&cases::load("time-new-york.json"), &FixedRules);
}

#[test]
fn fixtures_cover_the_required_spans() {
    for file in ["time-utc.json", "time-new-york.json"] {
        let cs = cases::load(file);
        for name in [
            "50 ms",
            "900 ms",
            "2 s",
            "90 s",
            "20 min",
            "1 h",
            "12 h",
            "3 d",
            "3 weeks",
            "4 months",
            "2 years",
            "15 years",
            "60 years",
            "DST spring forward 2026-03-08",
            "DST fall back 2026-11-01",
        ] {
            for count in [5, 10] {
                assert!(
                    cs.iter().any(|c| c.name == name && c.count == count),
                    "{file}: {name} count {count}"
                );
            }
        }
    }
}

#[test]
fn domain_validation() {
    let bad = |d| TimeScale::new(d, [0.0, 1.0], Utc).unwrap_err();
    assert_eq!(bad([f64::NAN, 1.0]), ScaleError::NonFiniteDomain);
    assert_eq!(bad([0.0, f64::INFINITY]), ScaleError::NonFiniteDomain);
    assert_eq!(bad([0.0, 8.64e15 + 2.0]), ScaleError::NonFiniteDomain);
    assert_eq!(bad([-8.64e15 - 2.0, 0.0]), ScaleError::NonFiniteDomain);
    assert!(TimeScale::new([-8.64e15, 8.64e15], [0.0, 1.0], Utc).is_ok());
}

#[test]
fn map_invert_and_degenerate() {
    let s = TimeScale::new([T0, T0 + 1000.0], [0.0, 200.0], Utc).unwrap();
    assert_eq!(s.map(T0 + 250.0), 50.0);
    assert_eq!(s.invert(50.0), T0 + 250.0);
    assert_eq!(s.map(T0 + 2000.0), 400.0); // extrapolates
    let d = TimeScale::new([T0, T0], [10.0, 30.0], Utc).unwrap();
    assert_eq!(d.map(T0 + 5.0), 20.0);
    assert!(d.ticks(5).is_empty());
    assert_eq!(d.nice(5).domain(), [T0 - 1000.0, T0 + 1000.0]);
}

#[test]
fn count_zero_and_reversed() {
    let s = TimeScale::new([T0, T0 + DAY * 3.0], [0.0, 1.0], Utc).unwrap();
    assert!(s.ticks(0).is_empty());
    let r = TimeScale::new([T0 + DAY * 3.0, T0], [0.0, 1.0], Utc).unwrap();
    let (a, b) = (s.ticks(6), r.ticks(6));
    assert_eq!(a, b);
    assert!(a.windows(2).all(|w| w[0].value < w[1].value));
    let n = r.nice(6).domain();
    assert!(n[0] > n[1], "stays reversed: {n:?}");
    assert_eq!([n[1], n[0]], s.nice(6).domain());
}

#[test]
fn ticks_include_both_domain_bounds() {
    let s = TimeScale::new([T0, T0 + 60_000.0], [0.0, 1.0], Utc).unwrap();
    let t = s.ticks(6);
    assert_eq!(t.first().unwrap().value, T0);
    assert_eq!(t.last().unwrap().value, T0 + 60_000.0);
}

#[test]
fn fixed_offset_shifts_midnight() {
    // UTC+5:30: local midnight 2026-01-02 is 18:30Z on 2026-01-01.
    let z = FixedOffset(5.5 * 3_600_000.0);
    let s = TimeScale::new([T0, T0 + 3.0 * DAY], [0.0, 1.0], z).unwrap();
    let t = s.ticks(3);
    assert_eq!(t[0].value, T0 + 18.5 * 3_600_000.0);
    assert_eq!(t[0].label, "Fri 02");
}

#[test]
fn pre_epoch_years() {
    // 50 Julian years ending at the epoch, in 10-year steps.
    let s = TimeScale::new([-50.0 * 365.25 * DAY, 0.0], [0.0, 1.0], Utc).unwrap();
    let labels: Vec<_> = s.ticks(5).into_iter().map(|t| t.label).collect();
    assert_eq!(labels, ["1930", "1940", "1950", "1960", "1970"]);
}

#[test]
fn far_years_print_signed() {
    let year = 365.2425 * DAY;
    let s = TimeScale::new([-4000.0 * year, -2000.0 * year], [0.0, 1.0], Utc).unwrap();
    let labels: Vec<_> = s.ticks(4).into_iter().map(|t| t.label).collect();
    assert!(labels.iter().all(|l| l.starts_with('-')), "{labels:?}");
    let s = TimeScale::new([9000.0 * year, 13_000.0 * year], [0.0, 1.0], Utc).unwrap();
    let labels: Vec<_> = s.ticks(4).into_iter().map(|t| t.label).collect();
    assert!(labels.iter().any(|l| l.len() == 5), "{labels:?}");
}
