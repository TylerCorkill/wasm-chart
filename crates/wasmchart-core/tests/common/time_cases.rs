//! Loader and checker for the d3 time fixtures (`fixtures/scale/time-*.json`,
//! made by `scripts/gen-time-fixtures.mjs`), shared by `time.rs` and `time_local.rs`.
#![allow(dead_code)]

use std::path::PathBuf;

use serde::Deserialize;
use wasmchart_core::scale::{ContinuousScale, TimeScale, TimeZone};

#[derive(Deserialize)]
pub struct FixtureTick {
    pub value: f64,
    pub label: String,
}

#[derive(Deserialize)]
pub struct Case {
    pub name: String,
    pub zone: String,
    pub count: usize,
    #[serde(rename = "domainMs")]
    pub domain_ms: [f64; 2],
    pub ticks: Vec<FixtureTick>,
    pub nice: [f64; 2],
}

pub fn load(name: &str) -> Vec<Case> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scale")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path:?}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path:?}: {e}"))
}

/// Every case matches exactly: tick instants (integer ms), labels and the niced domain.
pub fn check_all<Z: TimeZone + Clone>(cases: &[Case], zone: &Z) {
    assert!(cases.len() >= 30, "fixture has {} cases", cases.len());
    for c in cases {
        let tag = format!("{} / {} count {}", c.zone, c.name, c.count);
        let s = TimeScale::new(c.domain_ms, [0.0, 100.0], zone.clone()).unwrap();
        let ticks = s.ticks(c.count);
        let got: Vec<(f64, &str)> = ticks.iter().map(|t| (t.value, t.label.as_str())).collect();
        let want: Vec<(f64, &str)> = c
            .ticks
            .iter()
            .map(|t| (t.value, t.label.as_str()))
            .collect();
        assert_eq!(got, want, "{tag}: ticks");
        assert_eq!(s.nice(c.count).domain(), c.nice, "{tag}: nice");
    }
}
