//! Browser tests for the chart handle and the dummy chart (WART-28):
//! `wasm-pack test --headless --chrome crates/wasmchart-wasm --features canvas,fixtures`.
#![cfg(all(target_arch = "wasm32", feature = "canvas", feature = "fixtures"))]

use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_test::*;
use wasmchart_core::charts::build;
use wasmchart_core::charts::dummy::Dummy;
use wasmchart_core::scene::{Mark, Scene, Size};
use wasmchart_core::text::FixedMetrics;
use wasmchart_wasm::{Handle, dummy_build};
use web_sys::HtmlCanvasElement;

wasm_bindgen_test_configure!(run_in_browser);

fn handle() -> Handle {
    let canvas: HtmlCanvasElement = web_sys::window()
        .unwrap()
        .document()
        .unwrap()
        .create_element("canvas")
        .unwrap()
        .dyn_into()
        .unwrap();
    let mut h = Handle::new_canvas2d(canvas).unwrap_or_else(|_| panic!("no 2d context"));
    h.set_size(600.0, 300.0, 1.0);
    h
}

fn json(s: &str) -> JsValue {
    js_sys::JSON::parse(s).unwrap()
}

fn get(obj: &JsValue, key: &str) -> JsValue {
    js_sys::Reflect::get(obj, &key.into()).unwrap()
}

#[wasm_bindgen_test]
fn dummy_build_draws_one_rect_inside_the_scene() {
    let mut h = handle();
    assert_eq!(h.scene_json(), "null");
    dummy_build(&mut h, json(r#"{"type":"dummy","value":1}"#)).unwrap();
    let scene = Scene::from_json(&h.scene_json()).unwrap();
    assert_eq!(scene.size, Size { w: 600.0, h: 300.0 });
    let rects: Vec<_> = scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Rect { rect, .. } => Some(*rect),
            _ => None,
        })
        .collect();
    assert_eq!(rects.len(), 1);
    let r = rects[0];
    assert!(r.w > 0.0 && r.h > 0.0);
    assert!(r.x >= 0.0 && r.y >= 0.0 && r.x + r.w <= 600.0 && r.y + r.h <= 300.0);
    assert_eq!(h.warnings().unchecked_into::<js_sys::Array>().length(), 0);
    h.render().unwrap_or_else(|_| panic!("render failed"));
}

#[wasm_bindgen_test]
fn warn_true_gives_one_w000() {
    let mut h = handle();
    assert_eq!(h.warnings().unchecked_into::<js_sys::Array>().length(), 0);
    dummy_build(&mut h, json(r#"{"type":"dummy","value":1,"warn":true}"#)).unwrap();
    let list = h.warnings().unchecked_into::<js_sys::Array>();
    assert_eq!(list.length(), 1);
    let w = list.get(0);
    assert_eq!(get(&w, "code").as_string().as_deref(), Some("W000"));
    assert_eq!(get(&w, "path").as_string().as_deref(), Some("warn"));
    assert_eq!(
        get(&w, "message").as_string().as_deref(),
        Some("test warning")
    );
}

#[wasm_bindgen_test]
fn an_invalid_spec_returns_the_native_error_and_keeps_the_previous_scene() {
    let mut h = handle();
    dummy_build(&mut h, json(r#"{"type":"dummy","value":1}"#)).unwrap();
    let before = h.scene_json();

    let err = dummy_build(&mut h, json(r#"{"type":"dummy","value":"x"}"#)).unwrap_err();
    let native = build::<Dummy>(
        serde_json::from_str(r#"{"type":"dummy","value":"x"}"#).unwrap(),
        Vec::new(),
        Size { w: 600.0, h: 300.0 },
        &FixedMetrics,
    )
    .err()
    .expect("native build fails too");
    let wasmchart_core::charts::ChartError::Spec(native) = native else {
        panic!("expected a spec error");
    };
    assert_eq!(get(&err, "path").as_string().as_deref(), Some("value"));
    assert_eq!(get(&err, "message").as_string(), Some(native.message));
    assert_eq!(h.scene_json(), before);
}
