//! One export per chart type, `<type>_build`. Nothing else in the wasm refers to a chart's
//! code, so a chart nobody imports is dropped from the file (plan: "Chart trimming"). Adding a
//! chart means adding one function here and one `defineChart` object in JS.

#[cfg(feature = "fixtures")]
use wasm_bindgen::prelude::*;

#[cfg(feature = "fixtures")]
use crate::handle::Handle;

/// Test-only (X15): builds the dummy chart.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn dummy_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> {
    h.build::<wasmchart_core::charts::dummy::Dummy>(spec)
}
