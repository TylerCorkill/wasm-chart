//! WART-7 spike: wgpu with WebGPU or WebGL2 chosen at runtime, one device for many canvases.
//! Every export is prefixed `spike_`; WART-24 removes them.

use std::cell::{Cell, RefCell};

use wasm_bindgen::prelude::*;
use wasmchart_render::wgpu;
use web_sys::HtmlCanvasElement;

use crate::gpu_shared::{
    Gpu, Route, backend_name, clear_surface, clear_via_offscreen, create_gpu, err,
};

thread_local! {
    static GPU: RefCell<Option<Gpu>> = const { RefCell::new(None) };
    static DEVICES: Cell<u32> = const { Cell::new(0) };
    static DIRECT_GL_SHARING: Cell<Option<bool>> = const { Cell::new(None) };
}

/// Creates the instance, one adapter and one device; resolves to `"webgpu"` or `"webgl2"`.
#[wasm_bindgen]
pub async fn spike_gpu_init(force_webgl2: bool) -> Result<String, JsError> {
    if let Some(name) = GPU.with(|g| g.borrow().as_ref().map(|g| backend_name(&g.adapter))) {
        return Ok(name);
    }
    let webgpu = !force_webgl2 && wgpu::util::is_browser_webgpu_supported().await;
    let gpu = create_gpu(webgpu).await?;
    DEVICES.with(|d| d.set(d.get() + 1));

    let name = backend_name(&gpu.adapter);
    GPU.with(|g| *g.borrow_mut() = Some(gpu));
    Ok(name)
}

/// Number of `Device`s created on this page.
#[wasm_bindgen]
pub fn spike_gpu_device_count() -> u32 {
    DEVICES.with(Cell::get)
}

/// WebGL2 only: whether a surface on `canvas` (its own WebGL context) is usable with the shared
/// GL adapter. `false` is why the OffscreenCanvas route exists. `None` (undefined) on WebGPU.
#[wasm_bindgen]
pub fn spike_gpu_try_direct_gl(canvas: HtmlCanvasElement) -> Result<Option<bool>, JsError> {
    GPU.with(|g| {
        let g = g.borrow();
        let gpu = g.as_ref().ok_or_else(|| err("call spike_gpu_init first"))?;
        if !matches!(gpu.route, Route::Offscreen { .. }) {
            return Ok(None);
        }
        let ok = match gpu
            .instance
            .create_surface(wgpu::SurfaceTarget::Canvas(canvas))
        {
            Ok(surface) => gpu.adapter.is_surface_supported(&surface),
            Err(_) => false,
        };
        DIRECT_GL_SHARING.with(|d| d.set(Some(ok)));
        Ok(Some(ok))
    })
}

/// Clears `canvas` to the colour (components 0–1) through the shared device and presents it.
#[wasm_bindgen]
pub fn spike_gpu_clear(
    canvas: HtmlCanvasElement,
    r: f64,
    g: f64,
    b: f64,
    a: f64,
) -> Result<(), JsError> {
    let color = wgpu::Color { r, g, b, a };
    let (w, h) = (canvas.width().max(1), canvas.height().max(1));
    GPU.with(|cell| {
        let mut borrow = cell.borrow_mut();
        let gpu = borrow
            .as_mut()
            .ok_or_else(|| err("call spike_gpu_init first"))?;
        if let Route::Surfaces(list) = &mut gpu.route
            && !list.iter().any(|(c, _)| c == &canvas)
        {
            let surface = gpu
                .instance
                .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
                .map_err(err)?;
            list.push((canvas.clone(), surface));
        }
        let gpu = &*gpu;
        match &gpu.route {
            Route::Surfaces(list) => {
                let (_, surface) = list
                    .iter()
                    .find(|(c, _)| c == &canvas)
                    .expect("surface was just added");
                clear_surface(gpu, surface, w, h, color)
            }
            Route::Offscreen {
                canvas: off,
                surface,
            } => clear_via_offscreen(gpu, off, surface, &canvas, color),
        }
    })
}
