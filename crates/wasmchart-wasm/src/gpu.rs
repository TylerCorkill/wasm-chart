//! The GPU chart handle exported from `gpu.wasm` (WART-9): clears through wgpu on WebGPU or
//! WebGL2, sharing one device per page.

use std::cell::RefCell;

use wasm_bindgen::prelude::*;
use wasmchart_core::scene::Color;
use wasmchart_core::theme::Theme;
use wasmchart_render::wgpu;
use web_sys::HtmlCanvasElement;

use crate::gpu_pref::{self, Pref};
use crate::gpu_shared::{
    Gpu, Route, backend_name, clear_surface, clear_via_offscreen, create_gpu, err,
};

/// The one message for a forced WebGPU backend that isn't available (WART-39 reuses it).
const WEBGPU_UNAVAILABLE: &str =
    r#"wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))"#;

thread_local! {
    /// The page's shared device, created by the first successful `gpu_handle_new`.
    static GPU: RefCell<Option<Gpu>> = const { RefCell::new(None) };
}

/// Stores the GPU backend preference from `init({ gpu: { backend } })`: `"auto"`, `"webgpu"`
/// or `"webgl2"`. Other strings are ignored.
#[wasm_bindgen]
pub fn set_gpu_backend_pref(pref: &str) {
    gpu_pref::store(pref);
}

async fn device_for(pref: Pref) -> Result<Gpu, JsError> {
    let webgpu_available = || async { wgpu::util::is_browser_webgpu_supported().await };
    match pref {
        Pref::WebGl2 => create_gpu(false).await,
        Pref::WebGpu => {
            if !webgpu_available().await {
                return Err(JsError::new(WEBGPU_UNAVAILABLE));
            }
            create_gpu(true)
                .await
                .map_err(|_| JsError::new(WEBGPU_UNAVAILABLE))
        }
        Pref::Auto => {
            if webgpu_available().await
                && let Ok(gpu) = create_gpu(true).await
            {
                return Ok(gpu);
            }
            create_gpu(false).await
        }
    }
}

/// One chart drawn on one canvas through the shared wgpu device. Created only by
/// `gpu_handle_new`.
#[wasm_bindgen]
pub struct Handle {
    canvas: HtmlCanvasElement,
    /// WebGPU route: this canvas's own surface. `None` on the WebGL2 (OffscreenCanvas) route.
    surface: Option<wgpu::Surface<'static>>,
}

/// Creates a handle for `canvas`. The first call on the page creates the shared device using
/// the stored backend preference; later calls reuse it. A failed first call caches nothing.
#[wasm_bindgen]
pub async fn gpu_handle_new(canvas: HtmlCanvasElement) -> Result<Handle, JsError> {
    if GPU.with(|g| g.borrow().is_none()) {
        let gpu = device_for(gpu_pref::get()).await?;
        // Calls are serialised by the gpu package, so nothing else can have stored one meanwhile.
        GPU.with(|g| {
            g.borrow_mut().get_or_insert(gpu);
        });
    }
    GPU.with(|g| {
        let g = g.borrow();
        let gpu = g.as_ref().expect("device was just created");
        let surface = match gpu.route {
            Route::Surfaces(_) => Some(
                gpu.instance
                    .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
                    .map_err(err)?,
            ),
            Route::Offscreen { .. } => None,
        };
        Ok(Handle { canvas, surface })
    })
}

fn wgpu_color(c: Color) -> wgpu::Color {
    wgpu::Color {
        r: f64::from(c.r) / 255.0,
        g: f64::from(c.g) / 255.0,
        b: f64::from(c.b) / 255.0,
        a: f64::from(c.a) / 255.0,
    }
}

#[wasm_bindgen]
impl Handle {
    /// Clears the whole canvas (its size now) to the theme background.
    pub fn render(&mut self) -> Result<(), JsError> {
        let color = wgpu_color(Theme::light().background);
        GPU.with(|g| {
            let g = g.borrow();
            let gpu = g.as_ref().ok_or_else(|| err("no GPU device"))?;
            match (&gpu.route, &self.surface) {
                (Route::Surfaces(_), Some(surface)) => {
                    let (w, h) = (self.canvas.width().max(1), self.canvas.height().max(1));
                    clear_surface(gpu, surface, w, h, color)
                }
                (Route::Offscreen { canvas, surface }, _) => {
                    clear_via_offscreen(gpu, canvas, surface, &self.canvas, color)
                }
                (Route::Surfaces(_), None) => Err(err("handle has no surface")),
            }
        })
    }

    /// The resolved backend: `"webgpu"` or `"webgl2"`.
    pub fn backend(&self) -> String {
        GPU.with(|g| {
            g.borrow()
                .as_ref()
                .map(|gpu| backend_name(&gpu.adapter))
                .unwrap_or_default()
        })
    }
}
