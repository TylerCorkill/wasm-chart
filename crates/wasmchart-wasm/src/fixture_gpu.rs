//! Test-only GPU exports (features `fixtures` and `gpu`), built into `gpu.test.wasm` and never
//! into a release build (X15).

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use wasm_bindgen::prelude::*;
use wasmchart_core::scene::{Scene, Size};
use wasmchart_render::Renderer;
use wasmchart_render::gpu::{Backend, BackendPref, FrameStats, GpuRenderer};
use web_sys::HtmlCanvasElement;

use crate::gpu_pref::{self, Pref};

thread_local! {
    /// One renderer per canvas, so buffers are reused across calls.
    static RENDERERS: RefCell<Vec<(HtmlCanvasElement, Rc<RefCell<GpuRenderer>>)>> =
        const { RefCell::new(Vec::new()) };
    /// Stats and backend of the last frame of the most recently used renderer.
    static LAST: Cell<Option<(FrameStats, Backend)>> = const { Cell::new(None) };
}

fn pref() -> BackendPref {
    match gpu_pref::get() {
        Pref::Auto => BackendPref::Auto,
        Pref::WebGpu => BackendPref::WebGpu,
        Pref::WebGl2 => BackendPref::WebGl2,
    }
}

fn cached(canvas: &HtmlCanvasElement) -> Option<Rc<RefCell<GpuRenderer>>> {
    let key: &JsValue = canvas.as_ref();
    RENDERERS.with(|r| {
        r.borrow()
            .iter()
            .find(|(c, _)| AsRef::<JsValue>::as_ref(c) == key)
            .map(|(_, renderer)| Rc::clone(renderer))
    })
}

/// Renders a scene (JSON) onto `canvas` at `css_w` x `css_h` CSS px and `dpr` through wgpu.
///
/// The backend preference stored by `set_gpu_backend_pref` is read only when `canvas` gets its
/// renderer, which is then cached. Rejects with an `Error` whose message is the `Debug` form of
/// the `RenderError` (for example `WebGpuUnavailable`).
#[wasm_bindgen]
pub async fn fixture_render_gpu(
    canvas: HtmlCanvasElement,
    scene_json: String,
    css_w: f32,
    css_h: f32,
    dpr: f32,
) -> Result<(), JsError> {
    let scene = Scene::from_json(&scene_json).map_err(|e| JsError::new(&e.to_string()))?;
    let renderer = match cached(&canvas) {
        Some(r) => r,
        None => {
            let mut r = GpuRenderer::new(canvas.clone(), pref())
                .await
                .map_err(|e| JsError::new(&format!("{e:?}")))?;
            // A WebGPU canvas is not readable from the page on every runner (software
            // compositing shows it blank), so tests read its frames back through the GPU.
            if r.backend() == Backend::WebGpu {
                r.set_capture(true);
            }
            let r = Rc::new(RefCell::new(r));
            RENDERERS.with(|all| all.borrow_mut().push((canvas, Rc::clone(&r))));
            r
        }
    };
    let mut r = renderer.borrow_mut();
    r.render(&scene, Size { w: css_w, h: css_h }, dpr);
    LAST.with(|l| l.set(Some((r.stats(), r.backend()))));
    Ok(())
}

/// `{ drawCalls, instances, backend }` of the last frame of the most recently used renderer, or
/// `null` before the first render. `backend` is `"webgpu"` or `"webgl2"`.
#[wasm_bindgen]
pub fn fixture_gpu_stats() -> JsValue {
    let Some((stats, backend)) = LAST.with(Cell::get) else {
        return JsValue::NULL;
    };
    let obj = js_sys::Object::new();
    let set = |k: &str, v: JsValue| {
        let _ = js_sys::Reflect::set(&obj, &k.into(), &v);
    };
    set("drawCalls", stats.draw_calls.into());
    set("instances", stats.instances.into());
    set("backend", backend.as_str().into());
    obj.into()
}

/// The last frame drawn on `canvas` as `{ width, height, data }` (`data` is RGBA bytes, rows
/// tightly packed), copied out by the GPU. Rejects when the canvas has no WebGPU renderer or no
/// frame yet; WebGL2 canvases are read from the page instead.
#[wasm_bindgen]
pub async fn fixture_gpu_read_pixels(canvas: HtmlCanvasElement) -> Result<JsValue, JsError> {
    let capture = cached(&canvas)
        .and_then(|r| r.borrow().capture())
        .ok_or_else(|| JsError::new("no captured frame for this canvas"))?;
    let (width, height, rgba) = capture
        .read()
        .await
        .map_err(|e| JsError::new(&format!("{e:?}")))?;
    let obj = js_sys::Object::new();
    let set = |k: &str, v: JsValue| {
        let _ = js_sys::Reflect::set(&obj, &k.into(), &v);
    };
    set("width", width.into());
    set("height", height.into());
    set("data", js_sys::Uint8Array::from(rgba.as_slice()).into());
    Ok(obj.into())
}
