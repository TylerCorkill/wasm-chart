//! GPU renderer: draws a [`Scene`](wasmchart_core::scene::Scene) through wgpu on WebGPU or, when
//! WebGPU is missing, WebGL2.
//!
//! # Batching
//!
//! [`batch::build`] walks `scene.marks` in order and sorts each mark into one of three
//! pipelines, so a chart costs a handful of draw calls however many marks it has:
//!
//! | Mark | Pipeline | Instances |
//! |---|---|---|
//! | `Rect` | rect | 1 |
//! | `Path` (after `scene::flatten`) | segment | points − 1 |
//! | `Line` | segment | 1 (snapped on the CPU when `stroke.snap`) |
//! | `Point` | point | 1 |
//! | `Text` | none (the DOM label layer draws it) | 0 |
//!
//! Marks with non-finite coordinates, a Path with fewer than 2 points, a Point with radius <= 0
//! and strokes whose width is not a positive finite number are dropped before grouping. Each
//! maximal run of consecutive same-pipeline marks is one `draw` call, so draw order is
//! preserved; runs merge across dropped marks. All instances of a pipeline sit in one instance
//! buffer (grown to the next power of two when too small and reused across frames), each run
//! drawing its own slice of it. Instance data is split into several buffers only when it would
//! exceed the device's `max_buffer_size`; a run that crosses such a boundary costs extra draws.
//!
//! # Instance layouts (little endian, colours straight RGBA8, lengths in CSS px)
//!
//! - [`batch::RectInstance`], 20 bytes: `x, y, w, h: f32`, `color: u32`.
//! - [`batch::SegmentInstance`], 24 bytes: `ax, ay, bx, by, width: f32`, `color: u32`. A
//!   butt-capped quad; joins and dashes arrive with WART-25, so dashes draw solid and Path
//!   vertices show notches.
//! - [`batch::PointInstance`], 24 bytes: `x, y, radius, stroke_width: f32`, `fill, stroke: u32`.
//!   A quad of side `2 * (radius + stroke_width / 2) + 1`; the fragment shader fills inside the
//!   radius, strokes the band `|d - radius| <= stroke_width / 2` and discards the rest. A Point
//!   without a stroke has `stroke_width = 0` and `stroke = fill`.
//!
//! # Colour and anti-aliasing
//!
//! Canvas2D blends in sRGB space, so the surface uses a non-sRGB format (`Bgra8Unorm` or
//! `Rgba8Unorm`) when one is offered and colours go through unchanged. With only an `*Srgb`
//! format the shaders linearise colours (blending then differs from Canvas2D by about one level
//! per channel). Shaders output premultiplied colour (blend `One`, `OneMinusSrcAlpha`). The pass
//! renders to a 4x multisampled target resolved into the surface, or at 1x when the surface
//! format has no 4x support. The background is the clear colour.

pub mod batch;
pub mod buffers;
pub mod pipelines;

/// Which backend the caller wants; the string form is what `init({ gpu: { backend } })` stores.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum BackendPref {
    /// WebGPU when an adapter is available, else WebGL2.
    #[default]
    Auto,
    /// WebGPU only; creation fails with `WebGpuUnavailable` without an adapter.
    WebGpu,
    /// WebGL2 only.
    WebGl2,
}

impl BackendPref {
    /// Parses `"auto"`, `"webgpu"` or `"webgl2"`; anything else is `None`.
    pub fn parse(s: &str) -> Option<BackendPref> {
        match s {
            "auto" => Some(BackendPref::Auto),
            "webgpu" => Some(BackendPref::WebGpu),
            "webgl2" => Some(BackendPref::WebGl2),
            _ => None,
        }
    }
}

/// The backend a renderer actually uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    /// Browser WebGPU.
    WebGpu,
    /// WebGL2 through wgpu's GL backend.
    WebGl2,
}

impl Backend {
    /// `"webgpu"` or `"webgl2"`.
    pub fn as_str(self) -> &'static str {
        match self {
            Backend::WebGpu => "webgpu",
            Backend::WebGl2 => "webgl2",
        }
    }
}

/// Counters of the last frame (debug aid, reset on every `render`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct FrameStats {
    /// `draw` calls (the clear pass is not counted).
    pub draw_calls: u32,
    /// Instances drawn, summed over pipelines.
    pub instances: u32,
}

#[cfg(target_arch = "wasm32")]
pub use renderer::GpuRenderer;

/// The wgpu-backed renderer; browser only, because wgpu's canvas surfaces exist only on wasm32.
#[cfg(target_arch = "wasm32")]
mod renderer {
    use wasm_bindgen::JsValue;
    use wasmchart_core::scene::{Color, Scene, Size};
    use web_sys::HtmlCanvasElement;
    use wgpu::util::DeviceExt;

    use super::batch::{self, Kind};
    use super::buffers::GrowBuffer;
    use super::pipelines::{Pipelines, UNIFORM_SIZE};
    use super::{Backend, BackendPref, FrameStats};
    use crate::{RenderError, Renderer};

    const MSAA: u32 = 4;

    /// Draws scenes through wgpu. One device per renderer. The canvas's CSS size is the caller's
    /// job; `render` sets its backing store to `round(size * dpr)` on a change.
    pub struct GpuRenderer {
        canvas: HtmlCanvasElement,
        // Kept alive: dropping the adapter or instance lets the browser collect them, and a
        // WebGPU device whose adapter is gone is lost ("A valid external Instance reference no
        // longer exists" in Chromium), which draws nothing without any error.
        _instance: wgpu::Instance,
        _adapter: wgpu::Adapter,
        device: wgpu::Device,
        queue: wgpu::Queue,
        surface: wgpu::Surface<'static>,
        config: wgpu::SurfaceConfiguration,
        backend: Backend,
        linearize: bool,
        sample_count: u32,
        max_buffer_size: u64,
        max_texture_dimension: u32,
        pipelines: Pipelines,
        uniform: wgpu::Buffer,
        globals: wgpu::BindGroup,
        buffers: [Vec<GrowBuffer>; 3],
        /// Backing size the surface is configured for; `None` until the first frame.
        configured: Option<(u32, u32)>,
        msaa: Option<wgpu::TextureView>,
        stats: FrameStats,
        reported: bool,
        /// Whether the surface can be copied from (`COPY_SRC`).
        can_capture: bool,
        capture: Option<CaptureBuffer>,
    }

    /// The staging buffer of the last captured frame.
    struct CaptureBuffer {
        buffer: wgpu::Buffer,
        /// Offscreen colour target the frame is drawn into instead of the surface, so the copy
        /// never reads a swapchain texture (some software WebGPU stacks lose the device on that).
        target: Option<wgpu::Texture>,
        width: u32,
        height: u32,
        padded_row: u32,
    }

    /// Pixels of the last frame, copied out by the GPU (test aid, see [`GpuRenderer::set_capture`]).
    /// Owns what it needs, so it can be awaited without borrowing the renderer.
    pub struct Capture {
        buffer: wgpu::Buffer,
        width: u32,
        height: u32,
        padded_row: u32,
        bgra: bool,
    }

    impl Capture {
        /// Waits for the copy and returns `(width, height, rgba)`, rows tightly packed, colours as
        /// stored in the surface (premultiplied when the canvas is).
        pub async fn read(self) -> Result<(u32, u32, Vec<u8>), RenderError> {
            let slice = self.buffer.slice(..);
            let mapped = js_sys::Promise::new(&mut |resolve, reject| {
                slice.map_async(wgpu::MapMode::Read, move |r| {
                    let _ = match r {
                        Ok(()) => resolve.call0(&JsValue::NULL),
                        Err(e) => reject.call1(&JsValue::NULL, &JsValue::from_str(&e.to_string())),
                    };
                });
            });
            wasm_bindgen_futures::JsFuture::from(mapped)
                .await
                .map_err(|e| device_err(format!("{e:?}")))?;
            let (w, h) = (self.width as usize, self.height as usize);
            let mut out = Vec::with_capacity(w * h * 4);
            {
                let view = slice.get_mapped_range().map_err(device_err)?;
                for row in 0..h {
                    let start = row * self.padded_row as usize;
                    out.extend_from_slice(&view[start..start + w * 4]);
                }
            }
            self.buffer.unmap();
            if self.bgra {
                for px in out.as_chunks_mut::<4>().0 {
                    px.swap(0, 2);
                }
            }
            Ok((self.width, self.height, out))
        }
    }

    fn device_err(e: impl std::fmt::Display) -> RenderError {
        RenderError::Device(e.to_string())
    }

    fn adapter_backend(adapter: &wgpu::Adapter) -> Backend {
        match adapter.get_info().backend {
            wgpu::Backend::BrowserWebGpu => Backend::WebGpu,
            _ => Backend::WebGl2,
        }
    }

    fn instance(backends: wgpu::Backends) -> wgpu::Instance {
        let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
        desc.backends = backends;
        wgpu::Instance::new(desc)
    }

    async fn request_device(
        adapter: &wgpu::Adapter,
    ) -> Result<(wgpu::Device, wgpu::Queue), RenderError> {
        let adapter_limits = adapter.limits();
        let mut limits =
            wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter_limits.clone());
        limits.max_buffer_size = adapter_limits.max_buffer_size;
        adapter
            .request_device(&wgpu::DeviceDescriptor {
                required_limits: limits,
                ..Default::default()
            })
            .await
            .map_err(device_err)
    }

    /// sRGB-encoded channel in 0..1 to linear.
    fn to_linear(c: f64) -> f64 {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }

    /// The premultiplied clear colour for `bg`.
    fn clear_color(bg: Color, linearize: bool) -> wgpu::Color {
        let ch = |v: u8| {
            let c = f64::from(v) / 255.0;
            if linearize { to_linear(c) } else { c }
        };
        let a = f64::from(bg.a) / 255.0;
        wgpu::Color {
            r: ch(bg.r) * a,
            g: ch(bg.g) * a,
            b: ch(bg.b) * a,
            a,
        }
    }

    impl GpuRenderer {
        /// Creates the renderer for `canvas`. The canvas must not hold another context type.
        ///
        /// - `Auto`: WebGPU when an adapter exists and a device can be made, else WebGL2.
        /// - `WebGpu`: WebGPU only; `RenderError::WebGpuUnavailable` without an adapter.
        /// - `WebGl2`: the GL backend only.
        ///
        /// The WebGPU adapter and device are made before the canvas gets a context, so a failed
        /// attempt leaves the canvas free for the WebGL2 fallback.
        pub async fn new(
            canvas: HtmlCanvasElement,
            pref: BackendPref,
        ) -> Result<Self, RenderError> {
            let webgpu = match pref {
                BackendPref::WebGl2 => false,
                BackendPref::WebGpu | BackendPref::Auto => {
                    wgpu::util::is_browser_webgpu_supported().await
                }
            };
            if pref == BackendPref::WebGpu && !webgpu {
                return Err(RenderError::WebGpuUnavailable);
            }
            if webgpu {
                let inst = instance(wgpu::Backends::BROWSER_WEBGPU);
                let made = match inst
                    .request_adapter(&wgpu::RequestAdapterOptions::default())
                    .await
                {
                    Ok(adapter) => request_device(&adapter).await.map(|(d, q)| (adapter, d, q)),
                    Err(_) if pref == BackendPref::WebGpu => {
                        return Err(RenderError::WebGpuUnavailable);
                    }
                    Err(e) => Err(device_err(e)),
                };
                match made {
                    Ok((adapter, device, queue)) => {
                        let surface = inst
                            .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
                            .map_err(device_err)?;
                        return Self::finish(canvas, inst, adapter, device, queue, surface);
                    }
                    Err(e) if pref == BackendPref::WebGpu => return Err(e),
                    Err(_) => {}
                }
            }
            let inst = instance(wgpu::Backends::GL);
            let surface = inst
                .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
                .map_err(device_err)?;
            let adapter = inst
                .request_adapter(&wgpu::RequestAdapterOptions {
                    compatible_surface: Some(&surface),
                    ..Default::default()
                })
                .await
                .map_err(device_err)?;
            let (device, queue) = request_device(&adapter).await?;
            Self::finish(canvas, inst, adapter, device, queue, surface)
        }

        fn finish(
            canvas: HtmlCanvasElement,
            instance: wgpu::Instance,
            adapter: wgpu::Adapter,
            device: wgpu::Device,
            queue: wgpu::Queue,
            surface: wgpu::Surface<'static>,
        ) -> Result<Self, RenderError> {
            let caps = surface.get_capabilities(&adapter);
            // A non-sRGB format keeps colours unconverted, like Canvas2D.
            let format = caps
                .formats
                .iter()
                .copied()
                .find(|f| {
                    matches!(
                        f,
                        wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Rgba8Unorm
                    )
                })
                .or_else(|| caps.formats.first().copied())
                .ok_or_else(|| device_err("the surface offers no texture format"))?;
            let linearize = format.remove_srgb_suffix() != format;
            let mut config = surface
                .get_default_config(&adapter, 1, 1)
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
            let sample_count = if adapter
                .get_texture_format_features(format)
                .flags
                .sample_count_supported(MSAA)
            {
                MSAA
            } else {
                1
            };

            // A device error after construction (validation, out of memory) is logged, not a panic.
            device.on_uncaptured_error(std::sync::Arc::new(|e: wgpu::Error| {
                web_sys::console::error_1(&JsValue::from_str(&format!(
                    "wasmchart: gpu error: {e}"
                )));
            }));
            device.set_device_lost_callback(|reason, message| {
                web_sys::console::error_1(&JsValue::from_str(&format!(
                    "wasmchart: gpu device lost ({reason:?}): {message}"
                )));
            });
            let limits = device.limits();
            let pipelines = Pipelines::new(&device, format, sample_count);
            let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("wasmchart globals"),
                contents: &[0u8; UNIFORM_SIZE as usize],
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            });
            let globals = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("wasmchart globals"),
                layout: &pipelines.globals_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform.as_entire_binding(),
                }],
            });
            let backend = adapter_backend(&adapter);
            Ok(GpuRenderer {
                canvas,
                backend,
                _instance: instance,
                _adapter: adapter,
                device,
                queue,
                surface,
                config,
                linearize,
                sample_count,
                max_buffer_size: limits.max_buffer_size,
                max_texture_dimension: limits.max_texture_dimension_2d,
                pipelines,
                uniform,
                globals,
                buffers: [Vec::new(), Vec::new(), Vec::new()],
                configured: None,
                msaa: None,
                stats: FrameStats::default(),
                reported: false,
                // wgpu reports only RENDER_ATTACHMENT for a WebGPU canvas, which accepts COPY_SRC too.
                can_capture: backend == Backend::WebGpu
                    || caps.usages.contains(wgpu::TextureUsages::COPY_SRC),
                capture: None,
            })
        }

        /// The canvas this renderer draws on.
        pub fn canvas(&self) -> &HtmlCanvasElement {
            &self.canvas
        }

        /// The backend in use.
        pub fn backend(&self) -> Backend {
            self.backend
        }

        /// Samples per pixel of the colour target (4, or 1 when the format has no 4x support).
        pub fn sample_count(&self) -> u32 {
            self.sample_count
        }

        /// Makes later frames also be copied into a staging buffer that [`GpuRenderer::capture`]
        /// hands out. For tests of runners where the canvas cannot be read back from the page.
        /// Returns false (and does nothing) when the surface cannot be copied from.
        pub fn set_capture(&mut self, on: bool) -> bool {
            if on && !self.can_capture {
                return false;
            }
            let usage = wgpu::TextureUsages::RENDER_ATTACHMENT
                | if on {
                    wgpu::TextureUsages::COPY_SRC
                } else {
                    wgpu::TextureUsages::empty()
                };
            if self.config.usage != usage {
                self.config.usage = usage;
                self.configured = None;
            }
            if !on {
                self.capture = None;
            } else if self.capture.is_none() {
                // Created with the first captured frame.
                self.capture = Some(CaptureBuffer {
                    buffer: self.device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("wasmchart capture"),
                        size: 4,
                        usage: wgpu::BufferUsages::COPY_DST,
                        mapped_at_creation: false,
                    }),
                    target: None,
                    width: 0,
                    height: 0,
                    padded_row: 0,
                });
            }
            true
        }

        /// The last frame's pixels, when [`GpuRenderer::set_capture`] is on and a frame was drawn.
        pub fn capture(&self) -> Option<Capture> {
            let c = self.capture.as_ref().filter(|c| c.width > 0)?;
            Some(Capture {
                buffer: c.buffer.clone(),
                width: c.width,
                height: c.height,
                padded_row: c.padded_row,
                bgra: matches!(
                    self.config.format,
                    wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Bgra8UnormSrgb
                ),
            })
        }

        /// Counters of the last `render` call.
        pub fn stats(&self) -> FrameStats {
            self.stats
        }

        /// Logs the first post-construction failure; later ones stay silent.
        fn report(&mut self, what: &str) {
            if !self.reported {
                self.reported = true;
                web_sys::console::error_1(&JsValue::from_str(&format!(
                    "wasmchart: gpu frame skipped: {what}"
                )));
            }
        }

        /// Sizes the canvas and surface and the MSAA target for `w` x `h` device px, only when
        /// that changed.
        fn configure(&mut self, w: u32, h: u32) {
            if self.configured == Some((w, h)) {
                return;
            }
            self.config.width = w;
            self.config.height = h;
            // Configuring also sets the canvas's width and height on both backends.
            self.surface.configure(&self.device, &self.config);
            self.msaa = (self.sample_count > 1).then(|| {
                self.device
                    .create_texture(&wgpu::TextureDescriptor {
                        label: Some("wasmchart msaa"),
                        size: wgpu::Extent3d {
                            width: w,
                            height: h,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: self.sample_count,
                        dimension: wgpu::TextureDimension::D2,
                        format: self.config.format,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                        view_formats: &[],
                        texture_binding_view_dimension: None,
                    })
                    .create_view(&wgpu::TextureViewDescriptor::default())
            });
            self.configured = Some((w, h));
        }
    }

    impl Renderer for GpuRenderer {
        /// Draws `scene` at `size` (CSS px) and `dpr`; `scene.size` is ignored. A zero, negative
        /// or NaN size or `dpr` configures and draws nothing. A frame that cannot be acquired is
        /// skipped with one `console.error`.
        fn render(&mut self, scene: &Scene, size: Size, dpr: f32) {
            self.stats = FrameStats::default();
            let valid = size.w.is_finite()
                && size.h.is_finite()
                && dpr.is_finite()
                && size.w > 0.0
                && size.h > 0.0
                && dpr > 0.0;
            if !valid {
                return;
            }
            let w = (f64::from(size.w) * f64::from(dpr)).round();
            let h = (f64::from(size.h) * f64::from(dpr)).round();
            if w < 1.0 || h < 1.0 {
                return;
            }
            let limit = f64::from(self.max_texture_dimension);
            if w > limit || h > limit {
                self.report("the canvas is larger than the device's maximum texture size");
                return;
            }
            let (w, h) = (w as u32, h as u32);
            self.configure(w, h);

            let frame = match self.surface.get_current_texture() {
                wgpu::CurrentSurfaceTexture::Success(t) => t,
                wgpu::CurrentSurfaceTexture::Suboptimal(t) => {
                    // Draw this one, then reconfigure before the next.
                    self.configured = None;
                    t
                }
                other => {
                    self.configured = None;
                    self.report(&format!("could not acquire a surface texture ({other:?})"));
                    return;
                }
            };

            let batches = batch::build(scene, dpr, self.max_buffer_size);
            for kind in Kind::ALL {
                let k = kind.index();
                for (i, chunk) in batches.chunks[k].iter().enumerate() {
                    if self.buffers[k].len() <= i {
                        self.buffers[k].push(GrowBuffer::new());
                    }
                    self.buffers[k][i].upload(
                        &self.device,
                        &self.queue,
                        chunk,
                        self.max_buffer_size,
                    );
                }
            }
            // Backing size over dpr, so css * dpr / backing is exact in device px.
            let uniforms = [
                (w as f32) / dpr,
                (h as f32) / dpr,
                dpr,
                if self.linearize { 1.0 } else { 0.0 },
            ];
            let mut bytes = [0u8; UNIFORM_SIZE as usize];
            for (i, v) in uniforms.iter().enumerate() {
                bytes[i * 4..i * 4 + 4].copy_from_slice(&v.to_le_bytes());
            }
            self.queue.write_buffer(&self.uniform, 0, &bytes);

            if let Some(c) = &mut self.capture {
                let padded_row = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
                if c.target.is_none() || (c.width, c.height, c.padded_row) != (w, h, padded_row) {
                    c.buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("wasmchart capture"),
                        size: u64::from(padded_row) * u64::from(h),
                        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                        mapped_at_creation: false,
                    });
                    c.target = Some(self.device.create_texture(&wgpu::TextureDescriptor {
                        label: Some("wasmchart capture target"),
                        size: wgpu::Extent3d {
                            width: w,
                            height: h,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: self.config.format,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                            | wgpu::TextureUsages::COPY_SRC,
                        view_formats: &[],
                        texture_binding_view_dimension: None,
                    }));
                    (c.width, c.height, c.padded_row) = (w, h, padded_row);
                }
            }
            let surface_view = match self.capture.as_ref().and_then(|c| c.target.as_ref()) {
                Some(t) => t.create_view(&wgpu::TextureViewDescriptor::default()),
                None => frame
                    .texture
                    .create_view(&wgpu::TextureViewDescriptor::default()),
            };
            let (view, resolve, store) = match &self.msaa {
                Some(msaa) => (msaa, Some(&surface_view), wgpu::StoreOp::Discard),
                None => (&surface_view, None, wgpu::StoreOp::Store),
            };
            // In capture mode (tests), validation errors of this frame are logged.
            let scope = self
                .capture
                .is_some()
                .then(|| self.device.push_error_scope(wgpu::ErrorFilter::Validation));
            let mut encoder = self
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            {
                let attachments = [Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(clear_color(scene.background, self.linearize)),
                        store,
                    },
                })];
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("wasmchart scene"),
                    color_attachments: &attachments,
                    ..Default::default()
                });
                for d in &batches.draws {
                    let stride = d.kind.stride() as u64;
                    let Some(buffer) = self.buffers[d.kind.index()][d.chunk].buffer() else {
                        continue;
                    };
                    let from = u64::from(d.first) * stride;
                    let to = from + u64::from(d.count) * stride;
                    pass.set_pipeline(self.pipelines.get(d.kind));
                    pass.set_bind_group(0, &self.globals, &[]);
                    pass.set_vertex_buffer(0, buffer.slice(from..to));
                    pass.draw(0..4, 0..d.count);
                }
            }
            if let Some(c) = &self.capture {
                let padded_row = c.padded_row;
                encoder.copy_texture_to_buffer(
                    wgpu::TexelCopyTextureInfo {
                        texture: c.target.as_ref().expect("capture target"),
                        mip_level: 0,
                        origin: wgpu::Origin3d::ZERO,
                        aspect: wgpu::TextureAspect::All,
                    },
                    wgpu::TexelCopyBufferInfo {
                        buffer: &c.buffer,
                        layout: wgpu::TexelCopyBufferLayout {
                            offset: 0,
                            bytes_per_row: Some(padded_row),
                            rows_per_image: None,
                        },
                    },
                    wgpu::Extent3d {
                        width: w,
                        height: h,
                        depth_or_array_layers: 1,
                    },
                );
            }
            self.queue.submit([encoder.finish()]);
            self.queue.present(frame);
            if let Some(scope) = scope {
                let error = scope.pop();
                wasm_bindgen_futures::spawn_local(async move {
                    if let Some(e) = error.await {
                        web_sys::console::error_1(&JsValue::from_str(&format!(
                            "wasmchart: gpu validation error: {e}"
                        )));
                    }
                });
            }
            self.stats = FrameStats {
                draw_calls: batches.draws.len() as u32,
                instances: batches.instances(),
            };
        }
    }
}
