//! Stage counters for the browser specs (X7, WART-36). They are page-global, like the wasm
//! instance, and exist only in the test build (feature `fixtures`): in a release build `bump`
//! and `live` compile to nothing and no `fixture_debug_counters` export exists.

#[cfg(feature = "fixtures")]
use std::cell::Cell;

#[cfg(feature = "fixtures")]
use wasm_bindgen::prelude::*;

/// A counted stage.
#[derive(Clone, Copy)]
pub(crate) enum Counter {
    /// Stage 2 ran, on create and on every `update` that is not `'none'` (not on `setData`).
    Parse,
    /// Stage 3 ran (once per call, however many data objects came in).
    Ingest,
    /// Stage 4 ran.
    Transform,
    /// Stages 5 and 6 ran.
    Layout,
    /// Stage 7 ran.
    Marks,
    /// One painted frame.
    Render,
}

#[cfg(feature = "fixtures")]
thread_local! {
    static COUNTS: [Cell<u32>; 6] = const { [const { Cell::new(0) }; 6] };
    static LIVE: Cell<i64> = const { Cell::new(0) };
}

/// Adds one to `counter`.
#[cfg_attr(not(feature = "fixtures"), allow(unused_variables))]
pub(crate) fn bump(counter: Counter) {
    #[cfg(feature = "fixtures")]
    COUNTS.with(|c| {
        let cell = &c[counter as usize];
        cell.set(cell.get().wrapping_add(1));
    });
}

/// Adds `delta` to the number of live `Handle`s.
#[cfg_attr(not(feature = "fixtures"), allow(unused_variables))]
pub(crate) fn live(delta: i64) {
    #[cfg(feature = "fixtures")]
    LIVE.with(|l| l.set(l.get() + delta));
}

/// Test-only (X15): the instance's `WebAssembly.Memory`, for the leak spec.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_memory() -> JsValue {
    wasm_bindgen::memory()
}

/// Test-only (X15): `{ parse, ingest, transform, layout, marks, render, liveHandles }`.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_debug_counters() -> JsValue {
    let obj = js_sys::Object::new();
    let set = |k: &str, v: f64| {
        // Setting a property on a fresh plain object cannot fail.
        let _ = js_sys::Reflect::set(&obj, &k.into(), &v.into());
    };
    COUNTS.with(|c| {
        for (name, cell) in ["parse", "ingest", "transform", "layout", "marks", "render"]
            .into_iter()
            .zip(c.iter())
        {
            set(name, f64::from(cell.get()));
        }
    });
    set("liveHandles", LIVE.with(|l| l.get()) as f64);
    obj.into()
}
