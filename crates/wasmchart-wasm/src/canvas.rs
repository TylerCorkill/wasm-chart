//! The Canvas2D chart handle exported from `canvas.wasm`; its methods are in `handle.rs`.

use wasm_bindgen::prelude::*;
use wasmchart_render::canvas::CanvasRenderer;
use web_sys::HtmlCanvasElement;

use crate::handle::Handle;

#[wasm_bindgen]
impl Handle {
    /// Takes the canvas's `'2d'` context.
    #[wasm_bindgen(constructor)]
    pub fn new_canvas2d(canvas: HtmlCanvasElement) -> Result<Handle, JsError> {
        let renderer = CanvasRenderer::new(canvas)
            .map_err(|_| JsError::new("wasmchart: could not get a 2d context"))?;
        Ok(Handle::from_renderer(renderer))
    }
}
