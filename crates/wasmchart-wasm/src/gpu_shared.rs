//! wgpu device setup and clearing shared by the GPU `Handle` (WART-9) and the WART-7 spike.

use wasm_bindgen::prelude::*;
use wasmchart_render::wgpu;
use web_sys::{HtmlCanvasElement, ImageBitmapRenderingContext, OffscreenCanvas};

/// How each visible canvas gets its pixels.
pub(crate) enum Route {
    /// WebGPU: one surface per canvas, all on the shared device.
    Surfaces(Vec<(HtmlCanvasElement, wgpu::Surface<'static>)>),
    /// WebGL2: wgpu's GL adapter is bound to one WebGL context, so everything renders into one
    /// OffscreenCanvas and each frame is copied out with `transferToImageBitmap` (WART-7).
    Offscreen {
        canvas: OffscreenCanvas,
        surface: wgpu::Surface<'static>,
    },
}

pub(crate) struct Gpu {
    pub(crate) instance: wgpu::Instance,
    pub(crate) adapter: wgpu::Adapter,
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) route: Route,
}

pub(crate) fn err(msg: impl std::fmt::Display) -> JsError {
    JsError::new(&format!("wasmchart: {msg}"))
}

pub(crate) fn backend_name(adapter: &wgpu::Adapter) -> String {
    match adapter.get_info().backend {
        wgpu::Backend::BrowserWebGpu => "webgpu".into(),
        wgpu::Backend::Gl => "webgl2".into(),
        other => format!("{other:?}").to_lowercase(),
    }
}

/// Creates one instance, adapter and device on WebGPU (`webgpu`) or WebGL2.
pub(crate) async fn create_gpu(webgpu: bool) -> Result<Gpu, JsError> {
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

    Ok(Gpu {
        instance,
        adapter,
        device,
        queue,
        route,
    })
}

pub(crate) fn clear_surface(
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

/// WebGL2 route: clears the shared OffscreenCanvas at `w`×`h` and copies the frame into
/// `canvas` through its `bitmaprenderer` context.
pub(crate) fn clear_via_offscreen(
    gpu: &Gpu,
    off: &OffscreenCanvas,
    surface: &wgpu::Surface<'_>,
    canvas: &HtmlCanvasElement,
    color: wgpu::Color,
) -> Result<(), JsError> {
    let (w, h) = (canvas.width().max(1), canvas.height().max(1));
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
