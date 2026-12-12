//! The Canvas2D chart handle exported from `canvas.wasm`.

use wasm_bindgen::prelude::*;
use wasmchart_core::theme::LIGHT_BACKGROUND;
use wasmchart_render::canvas2d;
use web_sys::{CanvasRenderingContext2d, HtmlCanvasElement};

/// One chart drawn on one canvas through Canvas2D.
#[wasm_bindgen]
pub struct Handle {
    canvas: HtmlCanvasElement,
    ctx: CanvasRenderingContext2d,
}

#[wasm_bindgen]
impl Handle {
    /// Takes the canvas's `'2d'` context.
    #[wasm_bindgen(constructor)]
    pub fn new_canvas2d(canvas: HtmlCanvasElement) -> Result<Handle, JsError> {
        let ctx = canvas
            .get_context("2d")
            .ok()
            .flatten()
            .and_then(|c| c.dyn_into::<CanvasRenderingContext2d>().ok())
            .ok_or_else(|| JsError::new("wasmchart: could not get a 2d context"))?;
        Ok(Handle { canvas, ctx })
    }

    /// Clears the canvas's whole backing store (its size now) to the theme background.
    pub fn render(&mut self) -> Result<(), JsError> {
        canvas2d::clear(
            &self.ctx,
            self.canvas.width(),
            self.canvas.height(),
            LIGHT_BACKGROUND,
        );
        Ok(())
    }
}
