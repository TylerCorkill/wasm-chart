//! Test-only benchmark exports (features `fixtures` and `canvas` or `gpu`), built into
//! `<pkg>.test.wasm` and never into a release build (X15). `examples/perf` calls them (WART-32);
//! `fixture_bench_bin` (WART-35) times nothing itself: the page times the call.
//!
//! Each export times one run with `performance.now()` read inside the wasm and returns the
//! milliseconds. Handle and renderer creation, the canvas size and the wasm load are not timed
//! (D9).

use std::cell::Cell;

use wasm_bindgen::prelude::*;
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::spec::{BinsSpec, HistogramSpec, validate_bins};
use wasmchart_core::transform::bin;
use web_sys::HtmlCanvasElement;

use crate::handle::Handle;
use crate::{DataSetBuilder, DataSetHandle};

/// The container of every line benchmark, in CSS px.
const WIDTH: f32 = 800.0;
const HEIGHT: f32 = 400.0;

thread_local! {
    static BUILDS: Cell<u32> = const { Cell::new(0) };
}

/// Counts one `Handle::build` (called by it under `fixtures`).
pub(crate) fn count_build() {
    BUILDS.with(|b| b.set(b.get() + 1));
}

/// How many times `Handle::build` has run on this page. Tests read it before and after a call.
#[wasm_bindgen]
pub fn fixture_bench_build_count() -> u32 {
    BUILDS.with(Cell::get)
}

fn now_ms() -> f64 {
    web_sys::window()
        .and_then(|w| w.performance())
        .map_or(0.0, |p| p.now())
}

/// A handle for `canvas` with the package's renderer, sized 800×400 CSS px at `dpr`.
async fn new_handle(canvas: HtmlCanvasElement, dpr: f32) -> Result<Handle, JsValue> {
    #[cfg(feature = "canvas")]
    let mut h = Handle::new_canvas2d(canvas)?;
    #[cfg(feature = "gpu")]
    let mut h = crate::gpu_handle_new(canvas).await?;
    h.set_size(WIDTH, HEIGHT, dpr);
    Ok(h)
}

/// Ingests `x` and `y` as dataset 0 and builds the line chart (spec shape of WART-12).
fn ingest_and_build(h: &mut Handle, x: &[f64], y: &[f64]) -> Result<(), JsValue> {
    let mut b = DataSetBuilder::new("data".to_string());
    b.add_f64("x".to_string(), x.into());
    b.add_f64("y".to_string(), y.into());
    let data: DataSetHandle = b.finish()?;
    h.set_datasets(vec![data]);
    let spec = js_sys::JSON::parse(
        r#"{"type":"line","x":{"field":"x"},"y":{"field":"y"},"series":[{"id":"a","data":{"$data":0}}]}"#,
    )?;
    crate::charts::line_build(h, spec)
}

/// Draws and waits for the GPU (WebGPU: the queue's completion; WebGL2: `finish()`); Canvas2D
/// has nothing to wait for.
async fn render_and_wait(h: &mut Handle) -> Result<(), JsValue> {
    h.render()?;
    #[cfg(feature = "gpu")]
    h.renderer.wait_idle().await;
    Ok(())
}

/// One first-draw run: ingest, build, render and the completion wait, in ms. The canvas is fresh
/// (so the surface is configured by this run's render). Rejects with the renderer's error.
#[wasm_bindgen]
pub async fn fixture_bench_line_first_draw(
    canvas: HtmlCanvasElement,
    x: Vec<f64>,
    y: Vec<f64>,
    dpr: f32,
) -> Result<f64, JsValue> {
    let mut h = new_handle(canvas, dpr).await?;
    let t0 = now_ms();
    ingest_and_build(&mut h, &x, &y)?;
    render_and_wait(&mut h).await?;
    Ok(now_ms() - t0)
}

/// One redraw run: builds and renders once (untimed, with the completion wait), then times one
/// more `render` of the built scene and its completion wait, in ms. Builds exactly once.
#[wasm_bindgen]
pub async fn fixture_bench_line_redraw(
    canvas: HtmlCanvasElement,
    x: Vec<f64>,
    y: Vec<f64>,
    dpr: f32,
) -> Result<f64, JsValue> {
    let mut h = new_handle(canvas, dpr).await?;
    ingest_and_build(&mut h, &x, &y)?;
    render_and_wait(&mut h).await?;
    let t0 = now_ms();
    render_and_wait(&mut h).await?;
    Ok(now_ms() - t0)
}

/// Parses a `bins` value the way a histogram spec does (path-aware errors such as `bins.count`):
/// it is put into a one-value histogram spec and run through the full parser.
fn parse_bins(spec: JsValue) -> Result<Option<BinsSpec>, JsValue> {
    if spec.is_null() || spec.is_undefined() {
        return Ok(None);
    }
    let bins: serde_json::Value = serde_wasm_bindgen::from_value(spec).map_err(|e| {
        crate::data::error_object(&wasmchart_core::error::SpecError::new(
            "bins",
            e.to_string(),
        ))
    })?;
    let wrapper = serde_json::json!({ "type": "histogram", "data": { "$data": 0 }, "bins": bins });
    let data = DataSet::from_columns("data", vec![("values".to_string(), Column::F64(vec![0.0]))])
        .map_err(|e| crate::data::error_object(&e))?;
    let parsed: HistogramSpec = wasmchart_core::spec::parse_value(wrapper, &[data])
        .map_err(|e| crate::data::error_object(&e))?;
    let bins = parsed.bins;
    if let Some(b) = &bins {
        validate_bins(b).map_err(|e| crate::data::error_object(&e))?;
    }
    Ok(bins)
}

/// Bins `values` with `spec` (`null`/`undefined` is the default method) and returns the bin
/// count plus `total`, so the work cannot be optimised away. wasm-bindgen copies `values` into
/// wasm memory, the one copy an app pays. An invalid spec rejects with `{ path, message }`.
#[wasm_bindgen]
pub fn fixture_bench_bin(values: &[f64], spec: JsValue) -> Result<u32, JsValue> {
    let spec = parse_bins(spec)?;
    let binned = bin(values, spec.as_ref());
    Ok((binned.counts.len() as u64 + binned.total) as u32)
}
