//! The browser's local time zone for time scales (WART-14).
//!
//! Core has no web dependencies (D1), so its `TimeScale` takes a `TimeZone` from the
//! caller; here that is `JsLocal`, backed by `Date.prototype.getTimezoneOffset`.

#[cfg(feature = "fixtures")]
use wasm_bindgen::prelude::*;
use wasmchart_core::scale::TimeZone;

/// The viewer's local zone, read from a JS `Date`.
// Charts' time axes use it through `Handle::build` (WART-28), which exists only in a browser
// build; natively only the fixture export uses it.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct JsLocal;

impl TimeZone for JsLocal {
    /// `-getTimezoneOffset() * 60000` at `utc_ms`, the value as returned (fractional
    /// historical minutes are kept).
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        -js_sys::Date::new(&wasm_bindgen::JsValue::from_f64(utc_ms)).get_timezone_offset()
            * 60_000.0
    }
}

/// Offset of the browser's zone at the UTC instant `utc_ms`, for the browser test that
/// compares it with `Date.getTimezoneOffset`.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_zone_offset_ms(utc_ms: f64) -> f64 {
    JsLocal.offset_ms(utc_ms)
}
