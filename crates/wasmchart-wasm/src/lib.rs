//! wasm-bindgen boundary for wasmchart. Built once with feature `canvas`
//! (`canvas.wasm`) and once with feature `gpu` (`gpu.wasm`).

#[cfg(all(feature = "canvas", feature = "gpu"))]
compile_error!("enable exactly one of the features `canvas` or `gpu`");
