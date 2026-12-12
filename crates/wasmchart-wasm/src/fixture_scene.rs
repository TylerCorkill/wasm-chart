//! Conformance exports (WART-27, feature `fixtures`), built into `<pkg>.test.wasm` and never into
//! a release build (X15). `fixture_render_scene` draws a scene without its Text marks (labels are
//! DOM) through the package's own renderer; the existing `fixture_render_*` exports are unchanged.

use wasm_bindgen::prelude::*;
use wasmchart_core::scene::{Mark, Scene};
use web_sys::HtmlCanvasElement;

/// The scene JSON with every Text mark removed. The renderer still draws the background.
fn without_text(scene_json: &str) -> Result<String, JsError> {
    let mut scene = Scene::from_json(scene_json).map_err(|e| JsError::new(&e.to_string()))?;
    scene.marks.retain(|m| !matches!(m, Mark::Text { .. }));
    Ok(scene.to_json())
}

/// Renders a scene (JSON, Text marks dropped) onto `canvas` at `css_w` x `css_h` CSS px and `dpr`
/// with Canvas2D.
#[cfg(feature = "canvas")]
#[wasm_bindgen]
pub fn fixture_render_scene(
    canvas: HtmlCanvasElement,
    scene_json: &str,
    css_w: f32,
    css_h: f32,
    dpr: f32,
) -> Result<js_sys::Promise, JsError> {
    let json = without_text(scene_json)?;
    crate::fixture_canvas::fixture_render_canvas2d(canvas, &json, css_w, css_h, dpr)?;
    Ok(js_sys::Promise::resolve(&JsValue::UNDEFINED))
}

/// The backend of this build: `"canvas2d"`.
#[cfg(feature = "canvas")]
#[wasm_bindgen]
pub fn fixture_backend() -> Result<String, JsError> {
    Ok("canvas2d".to_string())
}

/// Renders a scene (JSON, Text marks dropped) onto `canvas` at `css_w` x `css_h` CSS px and `dpr`
/// through wgpu, on the backend chosen by `set_gpu_backend_pref` (X18).
#[cfg(feature = "gpu")]
#[wasm_bindgen]
pub async fn fixture_render_scene(
    canvas: HtmlCanvasElement,
    scene_json: String,
    css_w: f32,
    css_h: f32,
    dpr: f32,
) -> Result<(), JsError> {
    let json = without_text(&scene_json)?;
    crate::fixture_gpu::fixture_render_gpu(canvas, json, css_w, css_h, dpr).await
}

/// The backend the last `fixture_render_scene` used: `"webgpu"` or `"webgl2"`. It is known only
/// after a render, so this rejects before the first one.
#[cfg(feature = "gpu")]
#[wasm_bindgen]
pub fn fixture_backend() -> Result<String, JsError> {
    let stats = crate::fixture_gpu::fixture_gpu_stats();
    js_sys::Reflect::get(&stats, &"backend".into())
        .ok()
        .and_then(|v| v.as_string())
        .ok_or_else(|| JsError::new("fixture_backend: nothing has been rendered yet"))
}
