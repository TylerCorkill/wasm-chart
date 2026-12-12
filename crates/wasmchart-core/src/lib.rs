//! wasmchart engine: turns a chart spec and data into a renderer-independent scene.
//!
//! This crate must never depend on `web-sys`, `js-sys` or `wasm-bindgen`
//! (checked by `scripts/check-core-deps.sh`), so it builds and tests natively.

pub mod charts;
pub mod data;
pub mod guide;
pub mod layout;
pub mod scale;
pub mod scene;
pub mod spec;
pub mod theme;
pub mod transform;

/// Version of the engine crate.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::VERSION;

    #[test]
    fn version_is_not_empty() {
        assert!(!VERSION.is_empty());
    }
}

#[cfg(test)]
mod deliberate_failure {
    #[test]
    fn fails() {
        assert_eq!(1, 2);
    }
}
