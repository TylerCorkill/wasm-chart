//! One export per chart type, `<type>_build`. Nothing else in the wasm refers to a chart's
//! code, so a chart nobody imports is dropped from the file (plan: "Chart trimming"). Adding a
//! chart means adding one function here and one `defineChart` object in JS.

use wasm_bindgen::prelude::*;

use crate::handle::Handle;

/// Builds the line chart on `h` from `spec` (and the datasets already on the handle).
#[wasm_bindgen]
pub fn line_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> {
    h.build::<wasmchart_core::charts::line::Line>(spec)
}

/// Test-only (X15): builds the dummy chart.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn dummy_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> {
    h.build::<wasmchart_core::charts::dummy::Dummy>(spec)
}

/// Builds the histogram chart on `h` from `spec` (and the datasets already on the handle).
#[wasm_bindgen]
pub fn histogram_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> {
    h.build::<wasmchart_core::charts::histogram::Histogram>(spec)
}
