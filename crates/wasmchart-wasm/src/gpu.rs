//! The GPU chart handle exported from `gpu.wasm` (WART-9, WART-28): created on the page's one
//! shared wgpu device (`GpuShared`, WART-26); its methods are in `handle.rs`.

use wasm_bindgen::prelude::*;
use wasmchart_render::RenderError;
use wasmchart_render::gpu::{BackendPref, GpuRenderer, GpuShared};
use web_sys::HtmlCanvasElement;

use crate::gpu_pref::{self, Pref};
use crate::handle::Handle;

/// The one message for a forced WebGPU backend that isn't available (WART-39 reuses it).
const WEBGPU_UNAVAILABLE: &str =
    r#"wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))"#;

/// Stores the GPU backend preference from `init({ gpu: { backend } })`: `"auto"`, `"webgpu"`
/// or `"webgl2"`. Other strings are ignored.
#[wasm_bindgen]
pub fn set_gpu_backend_pref(pref: &str) {
    gpu_pref::store(pref);
}

fn pref() -> BackendPref {
    match gpu_pref::get() {
        Pref::Auto => BackendPref::Auto,
        Pref::WebGpu => BackendPref::WebGpu,
        Pref::WebGl2 => BackendPref::WebGl2,
    }
}

fn error(e: RenderError) -> JsError {
    match e {
        RenderError::WebGpuUnavailable => JsError::new(WEBGPU_UNAVAILABLE),
        other => JsError::new(&format!("wasmchart: {other}")),
    }
}

/// Creates a handle for `canvas`. The first call on the page creates the shared device using
/// the stored backend preference; later calls (concurrent ones too) reuse it. A failed first
/// call caches nothing.
#[wasm_bindgen]
pub async fn gpu_handle_new(canvas: HtmlCanvasElement) -> Result<Handle, JsError> {
    let renderer = GpuRenderer::new(canvas, pref()).await.map_err(error)?;
    Ok(Handle::from_renderer(renderer))
}

/// Like `gpu_handle_new`, without waiting: for a chart type change, which needs a new handle
/// inside a synchronous `update`. Uses the page's current device, so it fails before any chart
/// made one and after the device was lost.
#[wasm_bindgen]
pub fn gpu_handle_new_sync(canvas: HtmlCanvasElement) -> Result<Handle, JsError> {
    let shared = GpuShared::current()
        .ok_or_else(|| JsError::new("wasmchart: the gpu device is not ready yet"))?;
    let renderer = GpuRenderer::with_shared(canvas, shared).map_err(error)?;
    Ok(Handle::from_renderer(renderer))
}

#[wasm_bindgen]
impl Handle {
    /// The resolved backend: `"webgpu"` or `"webgl2"`.
    pub fn backend(&self) -> String {
        self.renderer.backend().as_str().to_string()
    }

    /// Moves this chart onto the page's current device after a loss (WART-40). Nothing is
    /// drawn; the chart keeps its built scene, so the next `render` draws it again without
    /// running the pipeline. Throws when the page has no usable device.
    pub fn gpu_rebind(&mut self) -> Result<(), JsError> {
        self.renderer.rebind().map_err(error)
    }
}

/// The page's shared `GPUDevice` (WebGPU), or `null` on WebGL2 and before the first chart.
/// Page-level: the JS glue attaches its `lost` listener to it (WART-40).
#[wasm_bindgen]
pub fn gpu_shared_device() -> JsValue {
    GpuShared::current()
        .and_then(|s| s.webgpu_device())
        .unwrap_or(JsValue::NULL)
}

/// The shared WebGL2 `OffscreenCanvas`, or `null` on WebGPU and before the first chart. The JS
/// glue listens for `webglcontextlost` and `webglcontextrestored` on it (WART-40).
#[wasm_bindgen]
pub fn gpu_shared_gl_canvas() -> JsValue {
    GpuShared::current()
        .and_then(|s| s.gl_canvas())
        .map_or(JsValue::NULL, JsValue::from)
}

/// One recovery attempt after a device or context loss: rebuilds the page's shared GPU state on
/// the same backend (never switching, X9). Resolves to whether it worked; the JS glue counts
/// attempts, then calls `gpu_rebind` and `render` on every live chart.
#[wasm_bindgen]
pub async fn gpu_recover() -> bool {
    GpuShared::recover().await.is_ok()
}
