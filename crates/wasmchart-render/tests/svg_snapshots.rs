#![cfg(feature = "testing")]

use wasmchart_core::scene::Scene;
use wasmchart_render::assert_svg_snapshot;

fn fixture(name: &str) -> Scene {
    let path = format!(
        "{}/../../tests/fixtures/{name}.scene.json",
        env!("CARGO_MANIFEST_DIR")
    );
    Scene::from_json(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn all_marks() {
    assert_svg_snapshot!("all-marks", &fixture("all-marks"));
}

#[test]
fn empty_axes() {
    assert_svg_snapshot!("empty-axes", &fixture("empty-axes"));
}
