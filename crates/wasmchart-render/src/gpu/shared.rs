//! The per-page GPU state shared by every [`GpuRenderer`](super::GpuRenderer) (WART-26).
//!
//! A page holds one [`GpuShared`]: the wgpu instance, adapter, device and queue, the pipelines
//! (keyed by surface format and sample count) and one multisample target. It lives for the page,
//! like the wasm instance (D9); destroying a chart releases only that chart's surface or bitmap
//! context.
//!
//! - **WebGPU**: one device; every chart owns a surface on its own canvas.
//! - **WebGL2**: wgpu's GL adapter is bound to the one WebGL context of the surface it was
//!   requested with, and a second canvas would open a second context (browsers cap those at
//!   about 16 and drop the oldest). So there is one `OffscreenCanvas` surface; each chart is
//!   drawn into it at its own size, then `transferToImageBitmap()` hands the frame to the chart
//!   canvas's `bitmaprenderer` context (`docs/spikes/wgpu.md`).

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use wasm_bindgen::{JsCast, JsValue};
use web_sys::{HtmlCanvasElement, OffscreenCanvas};

use super::pipelines::Pipelines;
use super::{Backend, BackendPref};
use crate::RenderError;

/// Samples per pixel of the colour target when the format supports it.
pub(crate) const MSAA: u32 = 4;

/// Surface format and sample count a set of pipelines is built for.
type PipelineKey = (wgpu::TextureFormat, u32);

/// A multisample colour target sized for one frame.
type MsaaSlot = ((u32, u32, wgpu::TextureFormat, u32), wgpu::TextureView);

/// Everything one page shares between its GPU charts.
pub struct GpuShared {
    // Kept alive: dropping the adapter or instance lets the browser collect them, and a WebGPU
    // device whose adapter is gone is lost ("A valid external Instance reference no longer
    // exists" in Chromium), which draws nothing without any error.
    instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    queue: wgpu::Queue,
    backend: Backend,
    max_buffer_size: u64,
    max_texture_dimension: u32,
    gl: Option<GlTarget>,
    pipelines: RefCell<Vec<(PipelineKey, Rc<Pipelines>)>>,
    msaa: RefCell<Option<MsaaSlot>>,
    /// Why the device was lost, once it was (set by the device-lost callback).
    lost: Arc<Mutex<Option<String>>>,
}

/// The WebGL2 route's single surface, on an `OffscreenCanvas`.
pub(crate) struct GlTarget {
    pub(crate) canvas: OffscreenCanvas,
    pub(crate) surface: wgpu::Surface<'static>,
    config: RefCell<wgpu::SurfaceConfiguration>,
    /// Backing size the surface is configured for; `None` until the first frame.
    configured: Cell<Option<(u32, u32)>>,
    pub(crate) format: wgpu::TextureFormat,
    pub(crate) sample_count: u32,
}

impl GlTarget {
    /// Resizes the shared surface to `w` x `h`, only when that differs from the last frame.
    pub(crate) fn configure(&self, device: &wgpu::Device, w: u32, h: u32) {
        if self.configured.get() == Some((w, h)) {
            return;
        }
        {
            let mut config = self.config.borrow_mut();
            config.width = w;
            config.height = h;
            // Configuring also sets the canvas's width and height.
            self.surface.configure(device, &config);
        }
        self.configured.set(Some((w, h)));
    }

    /// Forces the next frame to reconfigure.
    pub(crate) fn invalidate(&self) {
        self.configured.set(None);
    }
}

type WaitSlot = Rc<RefCell<Option<Result<Rc<GpuShared>, RenderError>>>>;

struct Waiter {
    resolve: js_sys::Function,
    slot: WaitSlot,
}

enum State {
    Idle,
    Initializing(Vec<Waiter>),
    Ready(Rc<GpuShared>),
}

/// What the page's backend resolved to, kept across losses and failed creations: after the
/// first success every new creation (a recovery, or a chart made during a loss) stays on this
/// backend and, for WebGL2, on the same `OffscreenCanvas` (WART-40, X9).
struct Resolved {
    pref: BackendPref,
    gl_canvas: Option<OffscreenCanvas>,
}

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State::Idle) };
    static RESOLVED: RefCell<Option<Resolved>> = const { RefCell::new(None) };
}

fn device_err(e: impl std::fmt::Display) -> RenderError {
    RenderError::Device(e.to_string())
}

fn instance(backends: wgpu::Backends) -> wgpu::Instance {
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = backends;
    // WebGL2 fences only signal after the browser's event loop has turned, so with the default
    // the resources of every frame drawn in that time (command buffers, views, deleted buffers)
    // stay held, and a page that draws and destroys charts quickly grows wasm memory. GL
    // orders its own commands, so deleting a resource the queued frames still use is safe:
    // treat a submission as complete at the next maintenance (WART-36).
    desc.backend_options.gl.fence_behavior = wgpu::GlFenceBehavior::AutoFinish;
    wgpu::Instance::new(desc)
}

async fn request_device(
    adapter: &wgpu::Adapter,
    lost: Arc<Mutex<Option<String>>>,
) -> Result<(wgpu::Device, wgpu::Queue), RenderError> {
    let adapter_limits = adapter.limits();
    let mut limits =
        wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter_limits.clone());
    limits.max_buffer_size = adapter_limits.max_buffer_size;
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            required_limits: limits,
            ..Default::default()
        })
        .await
        .map_err(device_err)?;
    // A device error after construction (validation, out of memory) is logged, not a panic.
    device.on_uncaptured_error(Arc::new(|e: wgpu::Error| {
        web_sys::console::error_1(&JsValue::from_str(&format!("wasmchart: gpu error: {e}")));
    }));
    device.set_device_lost_callback(move |reason, message| {
        let why = format!("({reason:?}): {message}");
        web_sys::console::error_1(&JsValue::from_str(&format!(
            "wasmchart: gpu device lost {why}"
        )));
        lost.lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_or_insert(why);
    });
    Ok((device, queue))
}

/// The surface format charts draw in: a non-sRGB one keeps colours unconverted, like Canvas2D.
pub(crate) fn pick_format(caps: &wgpu::SurfaceCapabilities) -> Option<wgpu::TextureFormat> {
    caps.formats
        .iter()
        .copied()
        .find(|f| {
            matches!(
                f,
                wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Rgba8Unorm
            )
        })
        .or_else(|| caps.formats.first().copied())
}

/// 4 when `format` supports 4x multisampling on `adapter`, else 1.
pub(crate) fn sample_count_for(adapter: &wgpu::Adapter, format: wgpu::TextureFormat) -> u32 {
    if adapter
        .get_texture_format_features(format)
        .flags
        .sample_count_supported(MSAA)
    {
        MSAA
    } else {
        1
    }
}

/// The surface configuration charts use for `format`: render attachment, premultiplied alpha
/// when the surface offers it.
pub(crate) fn surface_config(
    surface: &wgpu::Surface<'_>,
    adapter: &wgpu::Adapter,
    caps: &wgpu::SurfaceCapabilities,
    format: wgpu::TextureFormat,
) -> Result<wgpu::SurfaceConfiguration, RenderError> {
    let mut config = surface
        .get_default_config(adapter, 1, 1)
        .ok_or_else(|| device_err("the surface is not supported by the adapter"))?;
    config.format = format;
    config.usage = wgpu::TextureUsages::RENDER_ATTACHMENT;
    config.view_formats = Vec::new();
    if caps
        .alpha_modes
        .contains(&wgpu::CompositeAlphaMode::PreMultiplied)
    {
        config.alpha_mode = wgpu::CompositeAlphaMode::PreMultiplied;
    }
    Ok(config)
}

impl GpuShared {
    /// The page's shared GPU state, created by the first call with the page-level `pref`
    /// (`init({ gpu: { backend } })`). Concurrent callers await the same creation; later callers
    /// get the same state whatever `pref` they pass, because the backend is page-level. A failed
    /// creation caches nothing, so a later call tries again; so does a lost device (see
    /// [`GpuShared::lost`]): the first call after the loss creates a new instance, adapter and
    /// device, with that call's `pref`.
    ///
    /// - `Auto`: WebGPU when an adapter exists and a device can be made, else WebGL2.
    /// - `WebGpu`: WebGPU only; `RenderError::WebGpuUnavailable` without an adapter.
    /// - `WebGl2`: the GL backend only.
    pub async fn get_or_init(pref: BackendPref) -> Result<Rc<GpuShared>, RenderError> {
        // Once the page has a backend it never changes, so a creation after a loss or a failed
        // recovery asks for that one only (WebGPU does not fall back to WebGL2).
        let (pref, reuse_canvas) = RESOLVED.with(|r| match &*r.borrow() {
            Some(r) => (r.pref, r.gl_canvas.clone()),
            None => (pref, None),
        });
        enum Role {
            Ready(Rc<GpuShared>),
            Wait(js_sys::Promise, WaitSlot),
            Lead,
        }
        let role = STATE.with(|s| {
            let mut state = s.borrow_mut();
            match &mut *state {
                State::Ready(shared) if shared.lost().is_none() => Role::Ready(Rc::clone(shared)),
                State::Ready(_) => {
                    // The device was lost (destroyed or its instance went away). It never comes
                    // back, so the next chart gets a new one; charts already on the old device
                    // keep skipping their frames.
                    *state = State::Initializing(Vec::new());
                    Role::Lead
                }
                State::Initializing(waiters) => {
                    let slot = Rc::new(RefCell::new(None));
                    let resolver = Rc::new(RefCell::new(None));
                    let captured = Rc::clone(&resolver);
                    let promise = js_sys::Promise::new(&mut |resolve, _| {
                        *captured.borrow_mut() = Some(resolve);
                    });
                    let resolve = resolver.borrow_mut().take().expect("promise executor ran");
                    waiters.push(Waiter {
                        resolve,
                        slot: Rc::clone(&slot),
                    });
                    Role::Wait(promise, slot)
                }
                State::Idle => {
                    *state = State::Initializing(Vec::new());
                    Role::Lead
                }
            }
        });
        match role {
            Role::Ready(shared) => Ok(shared),
            Role::Wait(promise, slot) => {
                let _ = wasm_bindgen_futures::JsFuture::from(promise).await;
                slot.borrow_mut()
                    .take()
                    .unwrap_or_else(|| Err(device_err("GPU initialisation did not finish")))
            }
            Role::Lead => {
                let result = Self::create(pref, reuse_canvas).await.map(Rc::new);
                if let Ok(shared) = &result {
                    RESOLVED.with(|r| {
                        *r.borrow_mut() = Some(Resolved {
                            pref: match shared.backend {
                                Backend::WebGpu => BackendPref::WebGpu,
                                Backend::WebGl2 => BackendPref::WebGl2,
                            },
                            gl_canvas: shared.gl.as_ref().map(|g| g.canvas.clone()),
                        });
                    });
                }
                let waiters = STATE.with(|s| {
                    let mut state = s.borrow_mut();
                    let previous = std::mem::replace(
                        &mut *state,
                        match &result {
                            Ok(shared) => State::Ready(Rc::clone(shared)),
                            Err(_) => State::Idle,
                        },
                    );
                    match previous {
                        State::Initializing(waiters) => waiters,
                        _ => Vec::new(),
                    }
                });
                for w in waiters {
                    *w.slot.borrow_mut() = Some(result.clone());
                    let _ = w.resolve.call0(&JsValue::NULL);
                }
                result
            }
        }
    }

    async fn create(
        pref: BackendPref,
        reuse_canvas: Option<OffscreenCanvas>,
    ) -> Result<GpuShared, RenderError> {
        let lost = Arc::new(Mutex::new(None));
        if pref != BackendPref::WebGl2 {
            // `request_adapter` resolves to an error when `navigator.gpu` is missing or gives no
            // adapter. It is the only adapter request, so the page sees exactly one.
            let inst = instance(wgpu::Backends::BROWSER_WEBGPU);
            let made = match inst
                .request_adapter(&wgpu::RequestAdapterOptions::default())
                .await
            {
                Ok(adapter) => request_device(&adapter, Arc::clone(&lost))
                    .await
                    .map(|(d, q)| (adapter, d, q)),
                Err(_) if pref == BackendPref::WebGpu => {
                    return Err(RenderError::WebGpuUnavailable);
                }
                Err(e) => Err(device_err(e)),
            };
            match made {
                Ok((adapter, device, queue)) => {
                    return Ok(Self::build(inst, adapter, device, queue, None, lost));
                }
                Err(e) if pref == BackendPref::WebGpu => return Err(e),
                Err(_) => {}
            }
        }
        // WebGL2: one OffscreenCanvas holds the page's only WebGL context.
        let inst = instance(wgpu::Backends::GL);
        // A recovery builds on the canvas the page's listeners are attached to.
        let recovering = reuse_canvas.is_some();
        let canvas = match reuse_canvas {
            Some(canvas) => canvas,
            None => OffscreenCanvas::new(1, 1)
                .map_err(|_| device_err("could not create an OffscreenCanvas"))?,
        };
        let surface = inst
            .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone()))
            .map_err(device_err)?;
        let adapter = inst
            .request_adapter(&wgpu::RequestAdapterOptions {
                compatible_surface: Some(&surface),
                ..Default::default()
            })
            .await
            .map_err(device_err)?;
        let (device, queue) = request_device(&adapter, Arc::clone(&lost)).await?;
        let caps = surface.get_capabilities(&adapter);
        let format =
            pick_format(&caps).ok_or_else(|| device_err("the surface offers no texture format"))?;
        let config = surface_config(&surface, &adapter, &caps, format)?;
        let sample_count = sample_count_for(&adapter, format);
        let gl = GlTarget {
            canvas,
            surface,
            config: RefCell::new(config),
            configured: Cell::new(None),
            format,
            sample_count,
        };
        // A restored context that is lost again, or cannot be used, fails the attempt. (Only a
        // recovery asks: the first creation makes exactly one `getContext('webgl2')` call.)
        if recovering {
            let usable = gl
                .canvas
                .get_context("webgl2")
                .ok()
                .flatten()
                .and_then(|c| c.dyn_into::<web_sys::WebGl2RenderingContext>().ok())
                .is_some_and(|c| !c.is_context_lost());
            if !usable {
                return Err(device_err("the WebGL2 context is lost"));
            }
        }
        Ok(Self::build(inst, adapter, device, queue, Some(gl), lost))
    }

    fn build(
        instance: wgpu::Instance,
        adapter: wgpu::Adapter,
        device: wgpu::Device,
        queue: wgpu::Queue,
        gl: Option<GlTarget>,
        lost: Arc<Mutex<Option<String>>>,
    ) -> GpuShared {
        let limits = device.limits();
        let backend = match adapter.get_info().backend {
            wgpu::Backend::BrowserWebGpu => Backend::WebGpu,
            _ => Backend::WebGl2,
        };
        let shared = GpuShared {
            instance,
            adapter,
            device,
            queue,
            backend,
            max_buffer_size: limits.max_buffer_size,
            max_texture_dimension: limits.max_texture_dimension_2d,
            gl,
            pipelines: RefCell::new(Vec::new()),
            msaa: RefCell::new(None),
            lost,
        };
        if let Some(gl) = &shared.gl {
            // The WebGL2 format is known now, so its pipelines are made with the device.
            shared.pipelines(gl.format, gl.sample_count);
        }
        shared
    }

    /// The backend the page resolved to.
    pub fn backend(&self) -> Backend {
        self.backend
    }

    /// The page's shared state if one was created and is still the current one; never creates.
    pub fn current() -> Option<Rc<GpuShared>> {
        STATE.with(|s| match &*s.borrow() {
            State::Ready(shared) => Some(Rc::clone(shared)),
            _ => None,
        })
    }

    /// Why the device was lost (reason and message), or `None` while it is usable. A lost
    /// device never comes back: renderers on it skip their frames, and the next
    /// [`GpuShared::get_or_init`] makes a new one.
    pub fn lost(&self) -> Option<String> {
        self.lost.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Marks the device as lost (what the device-lost callback does), so the next
    /// [`GpuShared::get_or_init`] makes a new one. Recovery uses it when the browser says the
    /// device or context is gone before wgpu's own callback ran, and for WebGL2, which has none.
    pub fn mark_lost(&self, why: &str) {
        self.lost
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_or_insert_with(|| why.to_string());
    }

    /// One recovery attempt (WART-40): replaces the current state, lost or not, with a new one on
    /// the same backend: a new adapter and device on WebGPU (one adapter request), new resources
    /// on the page's one `OffscreenCanvas` on WebGL2. On failure nothing is cached.
    pub async fn recover() -> Result<Rc<GpuShared>, RenderError> {
        if let Some(current) = Self::current() {
            current.mark_lost("recovering");
        }
        let shared = Self::get_or_init(BackendPref::Auto).await?;
        // A device lost while it was being made fails the attempt: the loss continues the episode.
        match shared.lost() {
            Some(why) => Err(device_err(format!("the new gpu device was lost {why}"))),
            None => Ok(shared),
        }
    }

    /// The shared `GPUDevice` on WebGPU; `None` on WebGL2.
    pub fn webgpu_device(&self) -> Option<JsValue> {
        self.device.as_webgpu().map(|d| JsValue::from(d.clone()))
    }

    /// The shared WebGL2 `OffscreenCanvas`; `None` on WebGPU.
    pub fn gl_canvas(&self) -> Option<OffscreenCanvas> {
        self.gl.as_ref().map(|g| g.canvas.clone())
    }

    /// The shared device.
    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    /// The shared queue.
    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    pub(crate) fn adapter(&self) -> &wgpu::Adapter {
        &self.adapter
    }

    pub(crate) fn max_buffer_size(&self) -> u64 {
        self.max_buffer_size
    }

    pub(crate) fn max_texture_dimension(&self) -> u32 {
        self.max_texture_dimension
    }

    /// The WebGL2 route's shared surface; `None` on WebGPU.
    pub(crate) fn gl(&self) -> Option<&GlTarget> {
        self.gl.as_ref()
    }

    /// A surface for one chart canvas on the shared instance (WebGPU route).
    pub(crate) fn create_surface(
        &self,
        canvas: &HtmlCanvasElement,
    ) -> Result<wgpu::Surface<'static>, RenderError> {
        self.instance
            .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
            .map_err(device_err)
    }

    /// The pipelines for a colour target of `format` with `sample_count` samples; shaders and
    /// pipelines are built on the first request for a pair and shared after that.
    pub(crate) fn pipelines(
        &self,
        format: wgpu::TextureFormat,
        sample_count: u32,
    ) -> Rc<Pipelines> {
        let mut all = self.pipelines.borrow_mut();
        if let Some((_, p)) = all.iter().find(|(k, _)| *k == (format, sample_count)) {
            return Rc::clone(p);
        }
        let p = Rc::new(Pipelines::new(&self.device, format, sample_count));
        all.push(((format, sample_count), Rc::clone(&p)));
        p
    }

    /// A multisample colour target of `w` x `h`. Charts render one after another, so a single
    /// target is kept and reused while the size repeats.
    pub(crate) fn msaa_view(
        &self,
        w: u32,
        h: u32,
        format: wgpu::TextureFormat,
        sample_count: u32,
    ) -> wgpu::TextureView {
        let key = (w, h, format, sample_count);
        let mut slot = self.msaa.borrow_mut();
        if let Some((k, view)) = slot.as_ref()
            && *k == key
        {
            return view.clone();
        }
        let view = self
            .device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("wasmchart msaa"),
                size: wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            })
            .create_view(&wgpu::TextureViewDescriptor::default());
        *slot = Some((key, view.clone()));
        view
    }
}

/// Downcasts a `getContext` result.
pub(crate) fn context_as<T: JsCast>(
    ctx: Result<Option<js_sys::Object>, JsValue>,
    what: &str,
) -> Result<T, RenderError> {
    ctx.ok()
        .flatten()
        .ok_or_else(|| device_err(format!("could not get a {what} context")))?
        .dyn_into()
        .map_err(|_| {
            device_err(format!(
                "the canvas holds another kind of context than {what}"
            ))
        })
}
