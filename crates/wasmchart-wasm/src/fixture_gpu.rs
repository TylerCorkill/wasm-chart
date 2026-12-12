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
    static RENDERERS: RefCell<Vec<Entry>> = const { RefCell::new(Vec::new()) };
    /// Stats and backend of the last frame of the most recently used renderer.
    static LAST: Cell<Option<(FrameStats, Backend)>> = const { Cell::new(None) };
}

/// A canvas, its renderer and the CPU time of its last `render` call in ms (WART-26).
struct Entry {
    canvas: HtmlCanvasElement,
    renderer: Rc<RefCell<GpuRenderer>>,
    last_ms: Cell<f64>,
}

/// Logs a Rust panic's message and location to `console.error` once per page. Without it a panic
/// in the wasm module is only an opaque `unreachable` page error.
fn log_panics() {
    thread_local! {
        static HOOKED: Cell<bool> = const { Cell::new(false) };
    }
    if !HOOKED.with(|h| h.replace(true)) {
        std::panic::set_hook(Box::new(|info| {
            web_sys::console::error_1(&JsValue::from_str(&format!("wasmchart panic: {info}")));
        }));
    }
}

fn now_ms() -> f64 {
    web_sys::window()
        .and_then(|w| w.performance())
        .map_or(0.0, |p| p.now())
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
            .find(|e| AsRef::<JsValue>::as_ref(&e.canvas) == key)
            .map(|e| Rc::clone(&e.renderer))
    })
}

/// Renders a scene (JSON) onto `canvas` at `css_w` x `css_h` CSS px and `dpr` through wgpu.
///
/// The backend preference stored by `set_gpu_backend_pref` is read only by the first renderer of
/// the page (the backend is page-level); every renderer is cached per canvas and shares the
/// page's one device (WART-26). Rejects with an `Error` whose message is the `Debug` form of
/// the `RenderError` (for example `WebGpuUnavailable`), and with the reason when the GPU device is
/// lost (before the frame, or while drawing it). A lost device is replaced by the next canvas that
/// renders for the first time.
#[wasm_bindgen]
pub async fn fixture_render_gpu(
    canvas: HtmlCanvasElement,
    scene_json: String,
    css_w: f32,
    css_h: f32,
    dpr: f32,
) -> Result<(), JsError> {
    log_panics();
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
            RENDERERS.with(|all| {
                all.borrow_mut().push(Entry {
                    canvas,
                    renderer: Rc::clone(&r),
                    last_ms: Cell::new(0.0),
                });
            });
            r
        }
    };
    let mut r = renderer.borrow_mut();
    let t0 = now_ms();
    r.render(&scene, Size { w: css_w, h: css_h }, dpr);
    let ms = now_ms() - t0;
    RENDERERS.with(|all| {
        let key: &JsValue = r.canvas().as_ref();
        if let Some(e) = all
            .borrow()
            .iter()
            .find(|e| AsRef::<JsValue>::as_ref(&e.canvas) == key)
        {
            e.last_ms.set(ms);
        }
    });
    LAST.with(|l| l.set(Some((r.stats(), r.backend()))));
    match r.lost() {
        Some(why) => Err(JsError::new(&format!("the gpu device was lost {why}"))),
        None => Ok(()),
    }
}

/// Destroys the page's GPU device the way a driver reset or a browser would (`GPUDevice.destroy()`),
/// to test how renderers behave afterwards. Returns false when no device exists yet.
#[wasm_bindgen]
pub fn fixture_gpu_destroy_device() -> bool {
    let Some(shared) = wasmchart_render::gpu::GpuShared::current() else {
        return false;
    };
    shared.device().destroy();
    true
}

/// Why the page's GPU device was lost, or `null` while it is usable or absent. The browser reports
/// a loss a moment after it happened, so tests poll this after `fixture_gpu_destroy_device`.
#[wasm_bindgen]
pub fn fixture_gpu_lost() -> Option<String> {
    wasmchart_render::gpu::GpuShared::current().and_then(|s| s.lost())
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

/// CPU milliseconds of the last `fixture_render_gpu` call of every canvas, one entry per canvas in
/// the order the canvases first rendered: a frame that re-renders all charts replaces all of them.
/// The time covers the synchronous `render` only: on WebGL2 that is resize, draw, submit and both
/// bitmap transfers; on WebGPU it is the render alone. There is no GPU wait. Empty before any
/// chart rendered.
#[wasm_bindgen]
pub fn fixture_gpu_timings() -> js_sys::Float64Array {
    let times: Vec<f64> =
        RENDERERS.with(|all| all.borrow().iter().map(|e| e.last_ms.get()).collect());
    js_sys::Float64Array::from(times.as_slice())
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
