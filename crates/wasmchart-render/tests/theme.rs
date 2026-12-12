//! SVG snapshots of the empty chart in both theme presets (WART-20). Same parameters as
//! `default_empty_chart`; only the theme differs.
#![cfg(feature = "testing")]

use wasmchart_core::guide::GridOptions;
use wasmchart_core::guide::fixture::empty_chart;
use wasmchart_core::scene::{Scene, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_core::theme::Theme;
use wasmchart_render::assert_svg_snapshot;

fn chart(theme: &Theme) -> Scene {
    empty_chart(
        Size { w: 640.0, h: 400.0 },
        [0.0, 100.0],
        [0.0, 1.0],
        Some("Empty chart"),
        Some("x"),
        Some("y"),
        GridOptions::default(),
        theme,
        &FixedMetrics,
    )
}

#[test]
fn theme_light() {
    assert_svg_snapshot!("theme-light", &chart(&Theme::light()));
}

#[test]
fn theme_dark() {
    assert_svg_snapshot!("theme-dark", &chart(&Theme::dark()));
}
