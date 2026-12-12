//! The Rust generator reproduces `tests/fixtures/gen-golden.json` (made by `gen.ts`).

#[path = "common/gen.rs"]
mod rng;

#[test]
fn matches_golden() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/gen-golden.json"
    );
    let golden: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let uniforms: Vec<f64> = golden["uniforms"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    let normals: Vec<f64> = golden["normals"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    assert_eq!((uniforms.len(), normals.len()), (1000, 1000));

    let mut g = rng::Gen::new(42);
    for (i, want) in uniforms.iter().enumerate() {
        assert_eq!(g.uniform(), *want, "uniform {i}");
    }
    for (i, want) in normals.iter().enumerate() {
        let got = g.normal();
        assert!((got - want).abs() <= 1e-12, "normal {i}: {got} vs {want}");
    }
}
