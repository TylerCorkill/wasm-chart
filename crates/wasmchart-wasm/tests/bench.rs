//! Browser tests for the benchmark exports (WART-32):
//! `wasm-pack test --headless --chrome crates/wasmchart-wasm --features canvas,fixtures`.
#![cfg(all(target_arch = "wasm32", feature = "canvas", feature = "fixtures"))]

use wasm_bindgen::JsCast;
use wasm_bindgen_test::*;
use wasmchart_wasm::{
    fixture_bench_bin, fixture_bench_build_count, fixture_bench_line_first_draw,
    fixture_bench_line_redraw,
};
use web_sys::HtmlCanvasElement;

wasm_bindgen_test_configure!(run_in_browser);

fn canvas() -> HtmlCanvasElement {
    web_sys::window()
        .unwrap()
        .document()
        .unwrap()
        .create_element("canvas")
        .unwrap()
        .dyn_into()
        .unwrap()
}

fn data(n: usize) -> (Vec<f64>, Vec<f64>) {
    let x = (0..n).map(|i| i as f64).collect();
    let y = (0..n).map(|i| (i as f64 * 0.1).sin() * 10.0).collect();
    (x, y)
}

#[wasm_bindgen_test]
async fn first_draw_returns_a_positive_finite_time_and_builds_once() {
    let (x, y) = data(1000);
    let before = fixture_bench_build_count();
    let c = canvas();
    let ms = fixture_bench_line_first_draw(c.clone(), x, y, 2.0)
        .await
        .unwrap_or_else(|_| panic!("first draw failed"));
    assert!(ms.is_finite() && ms > 0.0, "ms = {ms}");
    assert_eq!(fixture_bench_build_count() - before, 1);
    // 800x400 CSS px at DPR 2.
    assert_eq!((c.width(), c.height()), (1600, 800));
}

#[wasm_bindgen_test]
async fn redraw_returns_a_positive_finite_time_and_builds_once_per_call() {
    let (x, y) = data(1000);
    let before = fixture_bench_build_count();
    let ms = fixture_bench_line_redraw(canvas(), x.clone(), y.clone(), 1.0)
        .await
        .unwrap_or_else(|_| panic!("redraw failed"));
    assert!(ms.is_finite() && ms > 0.0, "ms = {ms}");
    assert_eq!(fixture_bench_build_count() - before, 1);
    fixture_bench_line_redraw(canvas(), x, y, 1.0)
        .await
        .unwrap_or_else(|_| panic!("redraw failed"));
    assert_eq!(fixture_bench_build_count() - before, 2);
}

fn js(json: &str) -> wasm_bindgen::JsValue {
    js_sys::JSON::parse(json).unwrap()
}

#[wasm_bindgen_test]
fn bench_bin_returns_bin_count_plus_total() {
    let values: Vec<f64> = (0..1000).map(f64::from).collect();
    assert_eq!(
        fixture_bench_bin(&values, js(r#"{"count":10}"#)).unwrap(),
        10 + 1000
    );
}

#[wasm_bindgen_test]
fn bench_bin_null_and_undefined_run_the_default_method() {
    let values: Vec<f64> = (0..1000).map(f64::from).collect();
    let a = fixture_bench_bin(&values, wasm_bindgen::JsValue::NULL).unwrap();
    let b = fixture_bench_bin(&values, wasm_bindgen::JsValue::UNDEFINED).unwrap();
    assert_eq!(a, b);
    assert!(a > 1000);
}

#[wasm_bindgen_test]
fn bench_bin_rejects_an_invalid_spec_with_its_path() {
    let values: Vec<f64> = (0..1000).map(f64::from).collect();
    let err = fixture_bench_bin(&values, js(r#"{"count":0}"#)).unwrap_err();
    let path = js_sys::Reflect::get(&err, &"path".into()).unwrap();
    assert_eq!(path.as_string().as_deref(), Some("bins.count"));
}
