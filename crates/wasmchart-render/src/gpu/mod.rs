//! GPU renderer: draws a `wasmchart_core::scene::Scene` through wgpu on WebGPU or, when
//! WebGPU is missing, WebGL2.
//!
//! # Batching
//!
//! [`build`](crate::gpu::batch::build) walks `scene.marks` in order and sorts each mark into one of four
//! pipelines, so a chart costs a handful of draw calls however many marks it has:
//!
//! | Mark | Pipeline | Instances |
//! |---|---|---|
//! | `Rect` | rect | 1 |
//! | `Path` (after `scene::flatten`) | segment, join | points − 1 segments, one join per corner |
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
//! A run of Path and Line marks is two draws: its segments, then its joins and round caps (see the
//! `stroke` module), plus one more per extra 64 distinct dash patterns in the frame.
//!
//! # Instance layouts (little endian, colours straight RGBA8, lengths in CSS px)
//!
//! - [`RectInstance`](crate::gpu::batch::RectInstance), 20 bytes: `x, y, w, h: f32`, `color: u32`.
//! - [`SegmentInstance`](crate::gpu::batch::SegmentInstance), 36 bytes: `ax, ay, bx, by, width: f32`, `color: u32`,
//!   `dist_start: f32`, `flags`, `dash: u32`. A quad from `a` to `b`, butt-capped unless the
//!   flags extend it, discarded where its dash pattern has a gap.
//! - [`JoinInstance`](crate::gpu::stroke::JoinInstance), 44 bytes: a join or round cap, drawn as a triangle strip of at most 24 vertices.
//! - [`PointInstance`](crate::gpu::batch::PointInstance), 24 bytes: `x, y, radius, stroke_width: f32`, `fill, stroke: u32`.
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
#[cfg(target_arch = "wasm32")]
pub mod shared;
pub mod stroke;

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
#[cfg(target_arch = "wasm32")]
pub use shared::GpuShared;

/// The wgpu-backed renderer; browser only, because wgpu's canvas surfaces exist only on wasm32.
#[cfg(target_arch = "wasm32")]
mod renderer {
    use std::rc::Rc;
    use std::sync::{Arc, Mutex};
    use std::task::{Poll, Waker};

    use wasm_bindgen::{JsCast, JsValue};
    use wasmchart_core::scene::{Color, Scene, Size};
    use web_sys::{HtmlCanvasElement, ImageBitmapRenderingContext, WebGl2RenderingContext};

    use super::batch::{self, Kind};
    use super::buffers::GrowBuffer;
    use super::pipelines::{Pipelines, UNIFORM_SIZE};
    use super::shared::{GpuShared, context_as, pick_format, sample_count_for, surface_config};
    use super::stroke::DASH_TABLE_BYTES;
    use super::{Backend, BackendPref, FrameStats};
    use crate::{RenderError, Renderer};

    /// Draws scenes through wgpu. The device, queue and pipelines come from the page's
    /// [`GpuShared`]; this holds one chart's canvas, its surface (WebGPU) or bitmap context
    /// (WebGL2), instance buffers and uniforms. The canvas's CSS size is the caller's job;
    /// `render` sets its backing store to `round(size * dpr)`.
    /// Resolves in a later task (a `MessageChannel` round trip, no timer clamping).
    async fn next_task() {
        let Ok(channel) = web_sys::MessageChannel::new() else {
            return;
        };
        let port = channel.port2();
        let promise = js_sys::Promise::new(&mut |resolve, _| {
            channel.port1().set_onmessage(Some(&resolve));
        });
        let _ = port.post_message(&JsValue::NULL);
        let _ = wasm_bindgen_futures::JsFuture::from(promise).await;
        channel.port1().close();
    }

    /// Shared between `wait_idle` and the queue's completion callback.
    #[derive(Default)]
    struct IdleState {
        done: bool,
        waker: Option<Waker>,
    }

    /// The last uploaded frame: the scene it came from and what is needed to draw it again.
    struct Uploaded {
        scene: Scene,
        dpr: f32,
        draws: Vec<batch::Draw>,
        dashes: super::stroke::DashTable,
        instances: u32,
    }

    pub struct GpuRenderer {
        canvas: HtmlCanvasElement,
        shared: Rc<GpuShared>,
        target: Target,
        format: wgpu::TextureFormat,
        linearize: bool,
        sample_count: u32,
        pipelines: Rc<Pipelines>,
        uniform: wgpu::Buffer,
        globals: wgpu::BindGroup,
        buffers: [Vec<GrowBuffer>; 4],
        /// One dash table and its bind group per 64 distinct dash patterns of a frame; there is
        /// always at least one, which solid strokes bind without reading.
        dashes: Vec<(wgpu::Buffer, wgpu::BindGroup)>,
        stats: FrameStats,
        last: Option<Uploaded>,
        reported: bool,
        /// Whether the surface can be copied from (`COPY_SRC`).
        can_capture: bool,
        capture: Option<CaptureBuffer>,
    }

    /// Where a chart's frames end up.
    enum Target {
        /// WebGPU: the chart's own surface on the shared device.
        Surface {
            surface: wgpu::Surface<'static>,
            config: wgpu::SurfaceConfiguration,
            /// Backing size the surface is configured for; `None` until the first frame.
            configured: Option<(u32, u32)>,
        },
        /// WebGL2: frames are drawn on the shared OffscreenCanvas and handed to this canvas's
        /// `bitmaprenderer` context.
        Bitmap(ImageBitmapRenderingContext),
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
        /// Creates the renderer for `canvas`, creating the page's [`GpuShared`] first when this
        /// is the first chart. `pref` matters only to that first call: the backend is
        /// page-level, so later charts get the backend the page already has. The canvas must not
        /// hold another context type: on WebGPU it gets a `webgpu` context, on WebGL2 a
        /// `bitmaprenderer` one, never both.
        pub async fn new(
            canvas: HtmlCanvasElement,
            pref: BackendPref,
        ) -> Result<Self, RenderError> {
            let shared = GpuShared::get_or_init(pref).await?;
            Self::with_shared(canvas, shared)
        }

        /// Creates the renderer for `canvas` on an existing [`GpuShared`].
        pub fn with_shared(
            canvas: HtmlCanvasElement,
            shared: Rc<GpuShared>,
        ) -> Result<Self, RenderError> {
            if let Some(why) = shared.lost() {
                return Err(device_err(format!("the gpu device was lost {why}")));
            }
            let (target, format, sample_count, can_capture) = match shared.gl() {
                Some(gl) => {
                    let ctx = context_as::<ImageBitmapRenderingContext>(
                        canvas.get_context("bitmaprenderer"),
                        "bitmaprenderer",
                    )?;
                    (Target::Bitmap(ctx), gl.format, gl.sample_count, false)
                }
                None => {
                    let surface = shared.create_surface(&canvas)?;
                    let caps = surface.get_capabilities(shared.adapter());
                    let format = pick_format(&caps)
                        .ok_or_else(|| device_err("the surface offers no texture format"))?;
                    let config = surface_config(&surface, shared.adapter(), &caps, format)?;
                    let target = Target::Surface {
                        surface,
                        config,
                        configured: None,
                    };
                    // wgpu reports only RENDER_ATTACHMENT for a WebGPU canvas, which accepts
                    // COPY_SRC too.
                    (
                        target,
                        format,
                        sample_count_for(shared.adapter(), format),
                        true,
                    )
                }
            };
            let linearize = format.remove_srgb_suffix() != format;
            let pipelines = shared.pipelines(format, sample_count);
            // Not `create_buffer_init`: a buffer mapped at creation throws a RangeError (which
            // wgpu unwraps into a panic) when the device is lost or cannot map memory, and
            // `write_buffer` on a lost device is a no-op.
            let uniform = shared.device().create_buffer(&wgpu::BufferDescriptor {
                label: Some("wasmchart globals"),
                size: UNIFORM_SIZE,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            shared
                .queue()
                .write_buffer(&uniform, 0, &[0u8; UNIFORM_SIZE as usize]);
            let globals = shared
                .device()
                .create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("wasmchart globals"),
                    layout: &pipelines.globals_layout,
                    entries: &[wgpu::BindGroupEntry {
                        binding: 0,
                        resource: uniform.as_entire_binding(),
                    }],
                });
            Ok(GpuRenderer {
                canvas,
                shared,
                target,
                format,
                linearize,
                sample_count,
                pipelines,
                uniform,
                globals,
                buffers: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
                dashes: Vec::new(),
                stats: FrameStats::default(),
                last: None,
                reported: false,
                can_capture,
                capture: None,
            })
        }

        /// Moves this renderer onto the page's current device after a loss (WART-40): a new
        /// surface or bitmap context on the same canvas, new pipelines, uniforms and buffers.
        /// Nothing is drawn; the next `render` uploads the scene again. On failure the renderer
        /// is unchanged.
        pub fn rebind(&mut self) -> Result<(), RenderError> {
            let shared = GpuShared::current()
                .ok_or_else(|| device_err("the gpu device is not ready yet"))?;
            let mut fresh = Self::with_shared(self.canvas.clone(), shared)?;
            if self.capture.is_some() {
                fresh.set_capture(true);
            }
            fresh.reported = false;
            *self = fresh;
            Ok(())
        }

        /// The canvas this renderer draws on.
        pub fn canvas(&self) -> &HtmlCanvasElement {
            &self.canvas
        }

        /// The backend in use (the page's).
        pub fn backend(&self) -> Backend {
            self.shared.backend()
        }

        /// Samples per pixel of the colour target (4, or 1 when the format has no 4x support).
        pub fn sample_count(&self) -> u32 {
            self.sample_count
        }

        /// Makes later frames also be copied into a staging buffer that [`GpuRenderer::capture`]
        /// hands out. For tests of runners where the canvas cannot be read back from the page.
        /// Returns false (and does nothing) on WebGL2, whose canvases are read from the page,
        /// and when the surface cannot be copied from.
        pub fn set_capture(&mut self, on: bool) -> bool {
            if on && !self.can_capture {
                return false;
            }
            if let Target::Surface {
                config, configured, ..
            } = &mut self.target
            {
                let usage = wgpu::TextureUsages::RENDER_ATTACHMENT
                    | if on {
                        wgpu::TextureUsages::COPY_SRC
                    } else {
                        wgpu::TextureUsages::empty()
                    };
                if config.usage != usage {
                    config.usage = usage;
                    *configured = None;
                }
            }
            if !on {
                self.capture = None;
            } else if self.capture.is_none() {
                // Created with the first captured frame.
                self.capture = Some(CaptureBuffer {
                    buffer: self.shared.device().create_buffer(&wgpu::BufferDescriptor {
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
                    self.format,
                    wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Bgra8UnormSrgb
                ),
            })
        }

        /// Why the page's GPU device was lost, or `None` while it is usable. After a loss
        /// `render` skips its frames (one `console.error`); create a new renderer to get a new
        /// device.
        pub fn lost(&self) -> Option<String> {
            self.shared.lost()
        }

        /// Counters of the last `render` call.
        /// Resolves once the GPU has finished the work submitted so far: WebGPU waits for the
        /// queue (`onSubmittedWorkDone`), WebGL2 calls `finish()` on the shared surface's
        /// context (the one wgpu uses). Used by the benchmarks (WART-32); a normal frame never
        /// waits.
        pub async fn wait_idle(&self) {
            match self.shared.gl() {
                None => {
                    let state = Arc::new(Mutex::new(IdleState::default()));
                    let cb = Arc::clone(&state);
                    self.shared.queue().on_submitted_work_done(move || {
                        let mut s = cb.lock().unwrap_or_else(|e| e.into_inner());
                        s.done = true;
                        if let Some(w) = s.waker.take() {
                            w.wake();
                        }
                    });
                    std::future::poll_fn(|cx| {
                        let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
                        if s.done {
                            Poll::Ready(())
                        } else {
                            s.waker = Some(cx.waker().clone());
                            Poll::Pending
                        }
                    })
                    .await;
                }
                Some(gl) => {
                    // Asking for the context again returns the one wgpu made.
                    if let Ok(Some(ctx)) = gl.canvas.get_context("webgl2")
                        && let Ok(ctx) = ctx.dyn_into::<WebGl2RenderingContext>()
                    {
                        // `finish()` returns at once in Chrome's command buffer, so a fence
                        // polled between tasks says when the GPU is really done.
                        ctx.finish();
                        let sync =
                            ctx.fence_sync(WebGl2RenderingContext::SYNC_GPU_COMMANDS_COMPLETE, 0);
                        ctx.flush();
                        if let Some(sync) = sync {
                            while ctx
                                .get_sync_parameter(&sync, WebGl2RenderingContext::SYNC_STATUS)
                                .as_f64()
                                != Some(f64::from(WebGl2RenderingContext::SIGNALED))
                            {
                                next_task().await;
                            }
                            ctx.delete_sync(Some(&sync));
                        }
                    }
                }
            }
        }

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

        /// Sizes the canvas and the surface for `w` x `h` device px, only when that changed.
        fn configure(&mut self, w: u32, h: u32) {
            match &mut self.target {
                Target::Surface {
                    surface,
                    config,
                    configured,
                } => {
                    if *configured == Some((w, h)) {
                        return;
                    }
                    config.width = w;
                    config.height = h;
                    // Configuring also sets the canvas's width and height.
                    surface.configure(self.shared.device(), config);
                    *configured = Some((w, h));
                }
                Target::Bitmap(_) => {
                    if let Some(gl) = self.shared.gl() {
                        gl.configure(self.shared.device(), w, h);
                    }
                    // Only on a change: resizing a canvas clears it.
                    if self.canvas.width() != w {
                        self.canvas.set_width(w);
                    }
                    if self.canvas.height() != h {
                        self.canvas.set_height(h);
                    }
                }
            }
        }

        /// Forces the next frame to reconfigure the surface.
        fn invalidate(&mut self) {
            match &mut self.target {
                Target::Surface { configured, .. } => *configured = None,
                Target::Bitmap(_) => {
                    if let Some(gl) = self.shared.gl() {
                        gl.invalidate();
                    }
                }
            }
        }
    }

    impl Renderer for GpuRenderer {
        /// Draws `scene` at `size` (CSS px) and `dpr`; `scene.size` is ignored. A zero, negative
        /// or NaN size or `dpr` configures and draws nothing (the shared WebGL2 surface is not
        /// resized either). A frame that cannot be acquired is skipped with one `console.error`.
        ///
        /// On WebGL2 resize, render, submit and both bitmap transfers happen in this one
        /// synchronous call, so another chart can never draw in between.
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
            let shared = Rc::clone(&self.shared);
            if let Some(why) = shared.lost() {
                self.report(&format!("the gpu device was lost {why}"));
                return;
            }
            let limit = f64::from(shared.max_texture_dimension());
            if w > limit || h > limit {
                self.report("the canvas is larger than the device's maximum texture size");
                return;
            }
            let (w, h) = (w as u32, h as u32);
            self.configure(w, h);
            let (device, queue) = (shared.device(), shared.queue());

            let acquired = match (&self.target, shared.gl()) {
                (Target::Surface { surface, .. }, _) => surface.get_current_texture(),
                (Target::Bitmap(_), Some(gl)) => gl.surface.get_current_texture(),
                (Target::Bitmap(_), None) => unreachable!("a bitmap target needs the GL surface"),
            };
            let frame = match acquired {
                wgpu::CurrentSurfaceTexture::Success(t) => t,
                wgpu::CurrentSurfaceTexture::Suboptimal(t) => {
                    // Draw this one, then reconfigure before the next.
                    self.invalidate();
                    t
                }
                other => {
                    self.invalidate();
                    self.report(&format!("could not acquire a surface texture ({other:?})"));
                    return;
                }
            };

            let max_buffer_size = shared.max_buffer_size();
            // The same scene at the same dpr (a redraw) keeps the instance buffers of the last
            // frame: nothing is batched or uploaded again (WART-32).
            let reuse = self
                .last
                .as_ref()
                .is_some_and(|f| f.dpr.to_bits() == dpr.to_bits() && f.scene == *scene);
            if !reuse {
                let batches = batch::build(scene, dpr, max_buffer_size);
                for kind in Kind::ALL {
                    let k = kind.index();
                    for (i, chunk) in batches.chunks[k].iter().enumerate() {
                        if self.buffers[k].len() <= i {
                            self.buffers[k].push(GrowBuffer::new());
                        }
                        self.buffers[k][i].upload(device, queue, chunk, max_buffer_size);
                    }
                }
                self.last = Some(Uploaded {
                    scene: scene.clone(),
                    dpr,
                    instances: batches.instances(),
                    draws: batches.draws,
                    dashes: batches.dashes,
                });
            }
            let Some(last) = self.last.as_ref() else {
                return;
            };
            let stats = FrameStats {
                draw_calls: last.draws.len() as u32,
                instances: last.instances,
            };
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
            queue.write_buffer(&self.uniform, 0, &bytes);
            for i in 0..last.dashes.batches().max(1) {
                if self.dashes.len() <= i {
                    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("wasmchart dashes"),
                        size: DASH_TABLE_BYTES as u64,
                        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                        mapped_at_creation: false,
                    });
                    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: Some("wasmchart dashes"),
                        layout: &self.pipelines.dash_layout,
                        entries: &[wgpu::BindGroupEntry {
                            binding: 0,
                            resource: buffer.as_entire_binding(),
                        }],
                    });
                    self.dashes.push((buffer, group));
                }
                if i < last.dashes.batches() {
                    queue.write_buffer(&self.dashes[i].0, 0, &last.dashes.table_bytes(i));
                }
            }

            if let Some(c) = &mut self.capture {
                let padded_row = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
                if c.target.is_none() || (c.width, c.height, c.padded_row) != (w, h, padded_row) {
                    c.buffer = device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("wasmchart capture"),
                        size: u64::from(padded_row) * u64::from(h),
                        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                        mapped_at_creation: false,
                    });
                    c.target = Some(device.create_texture(&wgpu::TextureDescriptor {
                        label: Some("wasmchart capture target"),
                        size: wgpu::Extent3d {
                            width: w,
                            height: h,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: self.format,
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
            let msaa = (self.sample_count > 1)
                .then(|| shared.msaa_view(w, h, self.format, self.sample_count));
            let (view, resolve, store) = match &msaa {
                Some(msaa) => (msaa, Some(&surface_view), wgpu::StoreOp::Discard),
                None => (&surface_view, None, wgpu::StoreOp::Store),
            };
            // In capture mode (tests), validation errors of this frame are logged.
            let scope = self
                .capture
                .is_some()
                .then(|| device.push_error_scope(wgpu::ErrorFilter::Validation));
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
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
                for d in &last.draws {
                    let stride = d.kind.stride() as u64;
                    let Some(buffer) = self.buffers[d.kind.index()][d.chunk].buffer() else {
                        continue;
                    };
                    let from = u64::from(d.first) * stride;
                    let to = from + u64::from(d.count) * stride;
                    let stroke = matches!(d.kind, Kind::Segment | Kind::Join);
                    // A stroke draw with no dashed instance runs the variant without dashes.
                    let solid = stroke && d.dash_batch.is_none();
                    pass.set_pipeline(self.pipelines.get(d.kind, solid, d.opaque));
                    pass.set_bind_group(0, &self.globals, &[]);
                    if stroke && !solid {
                        let table = d.dash_batch.unwrap_or(0) as usize;
                        pass.set_bind_group(1, &self.dashes[table].1, &[]);
                    }
                    pass.set_vertex_buffer(0, buffer.slice(from..to));
                    pass.draw(0..d.vertices, 0..d.count);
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
            queue.submit([encoder.finish()]);
            queue.present(frame);
            if let (Target::Bitmap(ctx), Some(gl)) = (&self.target, shared.gl()) {
                // Hands the frame over before any other chart can resize the shared surface.
                match gl.canvas.transfer_to_image_bitmap() {
                    Ok(bitmap) => ctx.transfer_from_image_bitmap(&bitmap),
                    Err(_) => self.report("transferToImageBitmap failed"),
                }
            }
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
            self.stats = stats;
        }
    }
}
