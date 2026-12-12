//! Spec parsing across the wasm boundary (WART-12): a JS spec (data already replaced by
//! `{ "$data": <index> }` slots) becomes a validated `wasmchart_core::spec` type.

use serde::de::DeserializeOwned;
use wasm_bindgen::JsValue;
#[cfg(feature = "fixtures")]
use wasm_bindgen::prelude::*;
use wasmchart_core::data::DataSet;
use wasmchart_core::error::SpecError;
use wasmchart_core::spec::{Validate, parse_value};

/// Parses and validates `spec`; WART-28 uses this in `build`. Errors carry the path of the
/// offending field.
pub fn parse_spec<T: DeserializeOwned + Validate>(
    spec: JsValue,
    data: &[DataSet],
) -> Result<T, SpecError> {
    let value: serde_json::Value =
        serde_wasm_bindgen::from_value(spec).map_err(|e| SpecError::new("", e.to_string()))?;
    parse_value(value, data)
}

/// `undefined` on success, `{ path, message }` on failure.
#[cfg(feature = "fixtures")]
fn outcome<T: DeserializeOwned + Validate>(
    spec: JsValue,
    datasets: Vec<crate::DataSetHandle>,
) -> JsValue {
    let data: Vec<DataSet> = datasets.iter().map(|h| h.as_dataset().clone()).collect();
    match parse_spec::<T>(spec, &data) {
        Ok(_) => JsValue::UNDEFINED,
        Err(e) => crate::data::error_object(&e),
    }
}

/// Test-only (X15): parses a line spec; returns `undefined` or `{ path, message }`.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_parse_spec_line(spec: JsValue, datasets: Vec<crate::DataSetHandle>) -> JsValue {
    outcome::<wasmchart_core::spec::LineSpec>(spec, datasets)
}

/// Test-only (X15): parses a histogram spec; returns `undefined` or `{ path, message }`.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_parse_spec_histogram(spec: JsValue, datasets: Vec<crate::DataSetHandle>) -> JsValue {
    outcome::<wasmchart_core::spec::HistogramSpec>(spec, datasets)
}
