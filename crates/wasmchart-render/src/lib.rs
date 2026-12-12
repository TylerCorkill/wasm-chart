//! Renderers that draw a `wasmchart_core` scene.
//!
//! Features: `canvas` (Canvas2D through web-sys), `wgpu` (WebGPU with a WebGL2
//! fallback through wgpu) and `svg` (SVG string output).

/// wgpu, re-exported so the boundary crate uses exactly the renderer's version.
#[cfg(feature = "wgpu")]
pub use wgpu;

/// Canvas2D drawing.
#[cfg(feature = "canvas")]
pub mod canvas2d;

/// Canvas2D renderer (`CanvasRenderer`).
#[cfg(feature = "canvas")]
pub mod canvas;

/// SVG string output (`render_svg`).
#[cfg(feature = "svg")]
pub mod svg;
#[cfg(feature = "svg")]
pub use svg::{SvgOptions, render_svg};

/// Snapshot harness (`assert_svg_snapshot!`) over insta.
#[cfg(feature = "testing")]
pub mod testing;
/// GPU renderer (`GpuRenderer`): instance-buffer batching on wgpu.
#[cfg(feature = "wgpu")]
pub mod gpu;

use wasmchart_core::scene::{Scene, Size};

/// Draws a [`Scene`] onto a surface.
pub trait Renderer {
    /// Draws `scene` at `size` (CSS px) and device pixel ratio `dpr`. A non-positive or NaN
    /// size or `dpr` draws nothing.
    fn render(&mut self, scene: &Scene, size: Size, dpr: f32);
}

/// Why a renderer could not be created.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenderError {
    /// The canvas gave no 2D context.
    NoContext,
    /// WebGPU was requested but is not available.
    WebGpuUnavailable,
    /// The GPU device failed; the string says why.
    Device(String),
}

impl std::fmt::Display for RenderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RenderError::NoContext => f.write_str("no 2d context"),
            RenderError::WebGpuUnavailable => f.write_str("WebGPU unavailable"),
            RenderError::Device(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for RenderError {}
