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
