//! SVG snapshot of the generated empty chart (WART-19). The same scene is committed as
//! `tests/fixtures/empty-axes.scene.json` by `cargo run -p wasmchart-core --example dump_scenes`.
#![cfg(feature = "testing")]

use wasmchart_core::guide::fixture::default_empty_chart;
use wasmchart_core::scene::Scene;
use wasmchart_render::assert_svg_snapshot;

#[test]
fn empty_chart() {
    assert_svg_snapshot!("empty-chart", &default_empty_chart());
}

#[test]
fn committed_fixture_is_the_generated_scene() {
    let path = format!(
        "{}/../../tests/fixtures/empty-axes.scene.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let committed = Scene::from_json(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(committed, default_empty_chart());
}
