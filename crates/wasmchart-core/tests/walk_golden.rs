//! The Rust `walk` reproduces `tests/fixtures/walk-golden.json` (made by `gen.ts`) within 1e-10.

#[path = "common/gen.rs"]
mod rng;

#[test]
fn matches_golden() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/walk-golden.json"
    );
    let golden: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let n = golden["n"].as_u64().unwrap() as usize;
    let walks = golden["walks"].as_array().unwrap();
    assert_eq!((n, walks.len()), (20, 3));

    let mut g = rng::Gen::new(golden["seed"].as_u64().unwrap() as u32);
    for (w, want) in walks.iter().enumerate() {
        let got = g.walk(n);
        assert_eq!(got.len(), n);
        for (i, (got, want)) in got.iter().zip(want.as_array().unwrap()).enumerate() {
            let want = want.as_f64().unwrap();
            assert!(
                (got - want).abs() <= 1e-10,
                "walk {w}[{i}]: {got} vs {want}"
            );
        }
    }
}

#[test]
fn first_value_is_the_first_normal() {
    assert_eq!(rng::Gen::new(42).walk(1)[0], rng::Gen::new(42).normal());
}
