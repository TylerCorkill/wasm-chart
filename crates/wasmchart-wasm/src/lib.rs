//! wasm-bindgen boundary for wasmchart. Built once with feature `canvas`
//! (`canvas.wasm`) and once with feature `gpu` (`gpu.wasm`).

#[cfg(all(feature = "canvas", feature = "gpu"))]
compile_error!("enable exactly one of the features `canvas` or `gpu`");

use wasm_bindgen::prelude::*;

mod data;
pub use data::{DataSetBuilder, DataSetHandle};
mod spec;
pub use spec::parse_spec;

#[cfg(any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32")))]
mod counters;
#[cfg(all(
    feature = "fixtures",
    any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32"))
))]
pub use counters::{fixture_debug_counters, fixture_memory};

mod zone;
#[cfg(feature = "fixtures")]
pub use zone::fixture_zone_offset_ms;

/// Version of the wasm engine (placeholder export so every build has one real export).
#[wasm_bindgen]
pub fn version() -> String {
    wasmchart_core::VERSION.to_string()
}

// The browser-only GPU code (wgpu canvas surfaces) exists only on wasm32; the backend
// preference cell is plain Rust so `cargo test --features gpu` can test it natively.
#[cfg(all(feature = "gpu", target_arch = "wasm32"))]
mod gpu;
#[cfg(feature = "gpu")]
mod gpu_pref;
#[cfg(all(feature = "gpu", target_arch = "wasm32"))]
mod gpu_shared;
#[cfg(all(feature = "gpu", target_arch = "wasm32"))]
mod spike_gpu;
#[cfg(all(feature = "gpu", target_arch = "wasm32"))]
pub use gpu::{
    gpu_handle_new, gpu_handle_new_sync, gpu_recover, gpu_shared_device, gpu_shared_gl_canvas,
    set_gpu_backend_pref,
};

#[cfg(all(feature = "fixtures", feature = "gpu", target_arch = "wasm32"))]
mod fixture_gpu;

// The chart handle (WART-28): its renderer is the package's, so it needs the browser.
#[cfg(any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32")))]
mod handle;
#[cfg(any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32")))]
pub use handle::Handle;
#[cfg(any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32")))]
mod charts;
#[cfg(all(
    feature = "fixtures",
    any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32"))
))]
pub use charts::dummy_build;

// Benchmark exports (WART-32); the wasm-bindgen tests call them from Rust.
#[cfg(all(
    feature = "fixtures",
    any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32"))
))]
mod bench;
#[cfg(all(
    feature = "fixtures",
    any(feature = "canvas", all(feature = "gpu", target_arch = "wasm32"))
))]
pub use bench::{
    fixture_bench_bin, fixture_bench_build_count, fixture_bench_line_first_draw,
    fixture_bench_line_redraw,
};

#[cfg(feature = "canvas")]
mod canvas;
#[cfg(all(feature = "fixtures", feature = "canvas"))]
mod fixture_canvas;

#[cfg(all(
    feature = "fixtures",
    target_arch = "wasm32",
    any(feature = "canvas", feature = "gpu")
))]
mod fixture_scene;

mod text;
#[cfg(all(feature = "fixtures", target_arch = "wasm32"))]
pub use text::fixture_text_width;
pub use text::text_measure_invalidate;
