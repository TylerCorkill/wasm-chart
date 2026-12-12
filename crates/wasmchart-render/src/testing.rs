//! Snapshot harness over insta (feature `testing`). Snapshots live in `tests/snapshots/` at
//! the repo root; the caller passes the full snapshot name.

#[doc(hidden)]
pub use insta as __insta;

/// Renders `scene` with default [`SvgOptions`](crate::SvgOptions) and compares it to the
/// committed snapshot `tests/snapshots/<name>.snap` (+ `<name>.snap.svg`). Update with
/// `cargo insta review`.
#[macro_export]
macro_rules! assert_svg_snapshot {
    ($name:expr, $scene:expr) => {
        $crate::assert_svg_snapshot!($name, $scene, &$crate::SvgOptions::default())
    };
    // Same, with explicit `&SvgOptions` (conformance snapshots omit text).
    ($name:expr, $scene:expr, $options:expr) => {{
        let svg = $crate::render_svg($scene, $options);
        let mut settings = $crate::testing::__insta::Settings::clone_current();
        settings.set_snapshot_path(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/snapshots"
        ));
        settings.set_prepend_module_to_snapshot(false);
        settings.bind(|| {
            $crate::testing::__insta::assert_binary_snapshot!(
                &format!("{}.svg", $name),
                svg.into_bytes()
            );
        });
    }};
}
