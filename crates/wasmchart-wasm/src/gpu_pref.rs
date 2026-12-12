//! The GPU backend preference set by `init({ gpu: { backend } })` (X18). Plain storage so it
//! can be unit-tested natively; `set_gpu_backend_pref` is the wasm export around it.
// Natively only the tests use it (the export is wasm32-only).
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

use std::cell::Cell;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Pref {
    Auto,
    WebGpu,
    WebGl2,
}

thread_local! {
    static PREF: Cell<Pref> = const { Cell::new(Pref::Auto) };
}

/// Stores `"auto"`, `"webgpu"` or `"webgl2"`. Any other string is ignored: `init` has
/// already validated it.
pub(crate) fn store(pref: &str) {
    let parsed = match pref {
        "auto" => Pref::Auto,
        "webgpu" => Pref::WebGpu,
        "webgl2" => Pref::WebGl2,
        _ => return,
    };
    PREF.with(|p| p.set(parsed));
}

/// The stored preference; `Auto` if `store` was never called.
pub(crate) fn get() -> Pref {
    PREF.with(Cell::get)
}

#[cfg(test)]
mod tests {
    use super::{Pref, get, store};

    #[test]
    fn default_valid_values_and_unknown_ignored() {
        // Each test runs on its own thread, so the thread-local starts at its default.
        assert_eq!(get(), Pref::Auto);
        for (s, p) in [
            ("webgpu", Pref::WebGpu),
            ("webgl2", Pref::WebGl2),
            ("auto", Pref::Auto),
        ] {
            store(s);
            assert_eq!(get(), p);
        }
        store("webgl2");
        store("metal");
        assert_eq!(get(), Pref::WebGl2);
    }
}
