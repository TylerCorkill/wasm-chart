//! The binning transform against `numpy.histogram` (fixtures made by
//! `tests/fixtures/histogram/gen.py`). Values are read from the fixtures only.

use std::fs;
use std::path::PathBuf;

use serde_json::Value;
use wasmchart_core::spec::BinsSpec;
use wasmchart_core::transform::bin;

fn fixtures() -> Vec<(PathBuf, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/histogram");
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            let v = serde_json::from_str(&fs::read_to_string(&p).unwrap()).unwrap();
            (p, v)
        })
        .collect()
}

fn number(v: &Value) -> f64 {
    match v {
        Value::Null => f64::NAN,
        Value::String(s) if s == "Infinity" => f64::INFINITY,
        Value::String(s) if s == "-Infinity" => f64::NEG_INFINITY,
        other => other.as_f64().unwrap(),
    }
}

/// Distance between two f64 on the ordered bit pattern; +0 and -0 are equal.
fn ulps(a: f64, b: f64) -> u64 {
    fn key(x: f64) -> i64 {
        let bits = x.to_bits() as i64;
        if bits < 0 { i64::MIN - bits } else { bits }
    }
    key(a).abs_diff(key(b))
}

type Warning = (String, String, String);

#[test]
fn matches_numpy() {
    let files = fixtures();
    assert_eq!(files.len(), 10);
    let mut cases = 0;
    for (path, data) in files {
        let name = path.file_stem().unwrap().to_string_lossy().to_string();
        let values: Vec<f64> = data["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(number)
            .collect();
        for case in data["cases"].as_array().unwrap() {
            let at = format!("{name}/{}", case["name"].as_str().unwrap());
            let spec: Option<BinsSpec> = match &case["bins"] {
                Value::Null => None,
                b => Some(serde_json::from_value(b.clone()).unwrap()),
            };
            let got = bin(&values, spec.as_ref());

            let want_counts: Vec<u64> = case["counts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c.as_u64().unwrap())
                .collect();
            assert_eq!(got.counts, want_counts, "{at}: counts");
            assert_eq!(got.total, case["total"].as_u64().unwrap(), "{at}: total");

            let want_edges: Vec<f64> = case["edges"]
                .as_array()
                .unwrap()
                .iter()
                .map(number)
                .collect();
            assert_eq!(got.edges.len(), want_edges.len(), "{at}: edge count");
            for (i, (g, w)) in got.edges.iter().zip(&want_edges).enumerate() {
                assert!(ulps(*g, *w) <= 4, "{at}: edge {i}: {g} vs {w}");
            }

            let got_warnings: Vec<Warning> = got
                .warnings
                .iter()
                .map(|w| (w.code.to_string(), w.path.clone(), w.message.clone()))
                .collect();
            let want_warnings: Vec<Warning> = case["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .map(|w| {
                    let s = |k: &str| w[k].as_str().unwrap().to_string();
                    (s("code"), s("path"), s("message"))
                })
                .collect();
            assert_eq!(got_warnings, want_warnings, "{at}: warnings");
            cases += 1;
        }
    }
    assert_eq!(cases, 10 * 8 + 2);
}

#[test]
fn ulp_distance_is_on_the_ordered_bit_pattern() {
    assert_eq!(ulps(0.0, -0.0), 0);
    assert_eq!(ulps(1.0, f64::from_bits(1.0f64.to_bits() + 3)), 3);
    assert_eq!(ulps(-1.0, f64::from_bits((-1.0f64).to_bits() + 2)), 2);
}
