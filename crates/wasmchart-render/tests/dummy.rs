//! SVG snapshot of the dummy chart built through the generic pipeline (WART-28, X16).
#![cfg(feature = "testing")]

use wasmchart_core::charts::build;
use wasmchart_core::charts::dummy::Dummy;
use wasmchart_core::scene::{Mark, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_render::assert_svg_snapshot;

fn built() -> wasmchart_core::charts::Built<Dummy> {
    let spec = serde_json::from_str(r#"{"type":"dummy","value":1}"#).unwrap();
    build::<Dummy>(spec, Vec::new(), Size { w: 640.0, h: 400.0 }, &FixedMetrics)
        .unwrap_or_else(|e| panic!("build failed: {e}"))
}

#[test]
fn dummy() {
    assert_svg_snapshot!("dummy", &built().scene);
}

#[test]
fn the_one_rect_is_the_plot() {
    let built = built();
    let rects: Vec<_> = built
        .scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Rect { rect, .. } => Some(*rect),
            _ => None,
        })
        .collect();
    assert_eq!(rects, vec![built.layout.plot]);
}
