//! wasm-bindgen boundary for wasmchart. Built once with feature `canvas`
//! (`canvas.wasm`) and once with feature `gpu` (`gpu.wasm`).

#[cfg(all(feature = "canvas", feature = "gpu"))]
compile_error!("enable exactly one of the features `canvas` or `gpu`");

use wasm_bindgen::prelude::*;

/// Version of the wasm engine (placeholder export so every build has one real export).
#[wasm_bindgen]
pub fn version() -> String {
    wasmchart_core::VERSION.to_string()
}

#[cfg(feature = "gpu")]
mod spike_gpu;

#[cfg(feature = "canvas")]
mod canvas;
#[cfg(feature = "canvas")]
pub use canvas::Handle;
