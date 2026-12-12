//! Writes the generated scenes that are committed as fixtures: `tests/fixtures/empty-axes.scene.json`
//! (the empty chart from `guide::fixture`). CI runs this and fails on any diff, so the fixture
//! cannot drift from the generator.
//!
//! `cargo run -p wasmchart-core --example dump_scenes`

use std::path::Path;

use wasmchart_core::guide::fixture::default_empty_chart;

fn main() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures");
    let scene = default_empty_chart();
    let mut json = serde_json::to_string_pretty(&scene).expect("scene serialises");
    json.push('\n');
    let path = dir.join("empty-axes.scene.json");
    std::fs::write(&path, json).unwrap_or_else(|e| panic!("cannot write {}: {e}", path.display()));
    println!("wrote {}", path.display());
}
