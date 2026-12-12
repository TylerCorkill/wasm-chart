//! Test-only Canvas2D export (feature `fixtures` with `canvas`), built into `canvas.test.wasm`
//! and never into a release build (X15).

use wasm_bindgen::prelude::*;
use wasmchart_core::scene::{Scene, Size};
use wasmchart_render::Renderer;
use wasmchart_render::canvas::CanvasRenderer;
use web_sys::HtmlCanvasElement;

/// Renders a scene (JSON) onto `canvas` at `css_w` x `css_h` CSS px and `dpr`.
#[wasm_bindgen]
pub fn fixture_render_canvas2d(
    canvas: HtmlCanvasElement,
    scene_json: &str,
    css_w: f32,
    css_h: f32,
    dpr: f32,
) -> Result<(), JsError> {
    let scene = Scene::from_json(scene_json).map_err(|e| JsError::new(&e.to_string()))?;
    let mut renderer = CanvasRenderer::new(canvas).map_err(|e| JsError::new(&e.to_string()))?;
    renderer.render(&scene, Size { w: css_w, h: css_h }, dpr);
    Ok(())
}
