//! Test-only benchmark exports (features `fixtures` and `canvas` or `gpu`), built into
//! `<pkg>.test.wasm` and never into a release build (X15). `examples/perf` calls them (WART-32);
//! WART-35 adds its binning export here.
//!
//! Each export times one run with `performance.now()` read inside the wasm and returns the
//! milliseconds. Handle and renderer creation, the canvas size and the wasm load are not timed
//! (D9).

use std::cell::Cell;

use wasm_bindgen::prelude::*;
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
