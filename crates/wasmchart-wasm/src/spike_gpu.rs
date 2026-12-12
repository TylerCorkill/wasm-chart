//! WART-7 spike: wgpu with WebGPU or WebGL2 chosen at runtime, one device for many canvases.
//! Every export is prefixed `spike_`; WART-24 removes them.

use std::cell::{Cell, RefCell};

use wasm_bindgen::prelude::*;
use wasmchart_render::wgpu;
use web_sys::{HtmlCanvasElement, ImageBitmapRenderingContext, OffscreenCanvas};

/// How each visible canvas gets its pixels.
enum Route {
    /// WebGPU: one surface per canvas, all on the shared device.
    Surfaces(Vec<(HtmlCanvasElement, wgpu::Surface<'static>)>),
    /// WebGL2: wgpu's GL adapter is bound to one WebGL context, so everything renders into one
    /// OffscreenCanvas and each frame is copied out with `transferToImageBitmap`.
    Offscreen {
        canvas: OffscreenCanvas,
        surface: wgpu::Surface<'static>,
    },
}

struct Gpu {
    instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    queue: wgpu::Queue,
    route: Route,
}

thread_local! {
    static GPU: RefCell<Option<Gpu>> = const { RefCell::new(None) };
    static DEVICES: Cell<u32> = const { Cell::new(0) };
    static DIRECT_GL_SHARING: Cell<Option<bool>> = const { Cell::new(None) };
}

fn err(msg: impl std::fmt::Display) -> JsError {
    JsError::new(&format!("wasmchart: {msg}"))
}

fn backend_name(adapter: &wgpu::Adapter) -> String {
    match adapter.get_info().backend {
        wgpu::Backend::BrowserWebGpu => "webgpu".into(),
        wgpu::Backend::Gl => "webgl2".into(),
        other => format!("{other:?}").to_lowercase(),
    }
}

/// Creates the instance, one adapter and one device; resolves to `"webgpu"` or `"webgl2"`.
#[wasm_bindgen]
pub async fn spike_gpu_init(force_webgl2: bool) -> Result<String, JsError> {
    if let Some(name) = GPU.with(|g| g.borrow().as_ref().map(|g| backend_name(&g.adapter))) {
        return Ok(name);
    }
    let webgpu = !force_webgl2 && wgpu::util::is_browser_webgpu_supported().await;
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = if webgpu {
        wgpu::Backends::BROWSER_WEBGPU
    } else {
        wgpu::Backends::GL
    };
    let instance = wgpu::Instance::new(desc);

    let (adapter, route) = if webgpu {
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions::default())
            .await
            .map_err(err)?;
        (adapter, Route::Surfaces(Vec::new()))
    } else {
        let canvas =
            OffscreenCanvas::new(1, 1).map_err(|_| err("could not create an OffscreenCanvas"))?;
        let surface = instance
            .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone()))
            .map_err(err)?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                compatible_surface: Some(&surface),
                ..Default::default()
            })
            .await
            .map_err(err)?;
        (adapter, Route::Offscreen { canvas, surface })
    };

    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                .using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(err)?;
    DEVICES.with(|d| d.set(d.get() + 1));

    let name = backend_name(&adapter);
    GPU.with(|g| {
        *g.borrow_mut() = Some(Gpu {
            instance,
            adapter,
            device,
            queue,
            route,
        })
    });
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

fn clear_surface(
    gpu: &Gpu,
    surface: &wgpu::Surface<'_>,
    w: u32,
    h: u32,
    color: wgpu::Color,
) -> Result<(), JsError> {
    let config = surface
        .get_default_config(&gpu.adapter, w, h)
        .ok_or_else(|| err("surface is not supported by the adapter"))?;
    surface.configure(&gpu.device, &config);
    let frame = match surface.get_current_texture() {
        wgpu::CurrentSurfaceTexture::Success(t) | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
        _ => return Err(err("could not acquire a surface texture")),
    };
    let view = frame
        .texture
        .create_view(&wgpu::TextureViewDescriptor::default());
    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    {
        let attachments = [Some(wgpu::RenderPassColorAttachment {
            view: &view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(color),
                store: wgpu::StoreOp::Store,
            },
        })];
        let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            color_attachments: &attachments,
            ..Default::default()
        });
    }
    gpu.queue.submit([encoder.finish()]);
    gpu.queue.present(frame);
    Ok(())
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
            } => {
                off.set_width(w);
                off.set_height(h);
                clear_surface(gpu, surface, w, h, color)?;
                let bitmap = off
                    .transfer_to_image_bitmap()
                    .map_err(|_| err("transferToImageBitmap failed"))?;
                let ctx: ImageBitmapRenderingContext = canvas
                    .get_context("bitmaprenderer")
                    .map_err(|_| err("could not get a bitmaprenderer context"))?
                    .ok_or_else(|| err("could not get a bitmaprenderer context"))?
                    .dyn_into()
                    .map_err(|_| err("unexpected context type"))?;
                ctx.transfer_from_image_bitmap(&bitmap);
                Ok(())
            }
        }
    })
}
