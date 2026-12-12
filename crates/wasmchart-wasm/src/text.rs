//! Browser text measuring: `JsTextMeasure` calls a JS function (`js/measure.js`) and caches
//! widths. The cache is plain Rust over a measurer closure so it is unit-tested natively.

use std::cell::RefCell;
use std::collections::HashMap;

use wasm_bindgen::prelude::*;

/// Most entries the width cache holds; it is cleared when full.
const CACHE_CAP: usize = 10_000;

/// Width cache keyed by (font CSS, text).
#[derive(Default)]
struct WidthCache {
    map: HashMap<(String, String), f32>,
}

impl WidthCache {
    /// The cached width, or `measure(font_css, text)` stored for next time. The cache is
    /// cleared before an insert when it already holds `CACHE_CAP` entries.
    #[allow(dead_code)]
    fn get_or_measure(
        &mut self,
        font_css: &str,
        text: &str,
        measure: impl FnOnce(&str, &str) -> f32,
    ) -> f32 {
        let key = (font_css.to_string(), text.to_string());
        if let Some(w) = self.map.get(&key) {
            return *w;
        }
        let w = measure(font_css, text);
        if self.map.len() >= CACHE_CAP {
            self.map.clear();
        }
        self.map.insert(key, w);
        w
    }

    fn clear(&mut self) {
        self.map.clear();
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.map.len()
    }
}

thread_local! {
    static CACHE: RefCell<WidthCache> = RefCell::new(WidthCache::default());
}

/// Clears the width cache. Called when fonts finish loading, because the same CSS font string
/// can then measure differently.
#[wasm_bindgen]
pub fn text_measure_invalidate() {
    CACHE.with(|c| c.borrow_mut().clear());
}

/// The CSS `font` shorthand for a font: `[italic ]<weight> <size>px <family>`.
/// The family is passed through unescaped.
#[allow(dead_code)]
fn font_css(family: &str, size: f32, weight: u16, italic: bool) -> String {
    format!(
        "{}{} {}px {}",
        if italic { "italic " } else { "" },
        weight,
        size,
        family
    )
}

#[cfg(target_arch = "wasm32")]
mod js {
    use super::*;
    use wasmchart_core::scene::Font;
    use wasmchart_core::text::TextMeasure;

    #[wasm_bindgen(module = "/js/measure.js")]
    extern "C" {
        #[wasm_bindgen(js_name = measureTextWidth)]
        fn measure_text_width(font_css: &str, text: &str) -> f64;
    }

    /// Measures with the browser's canvas text metrics, so widths match the fonts the page
    /// actually uses. Throws (as a JS error) when `OffscreenCanvas` is unavailable.
    #[derive(Debug, Clone, Copy, Default)]
    #[allow(dead_code)]
    pub struct JsTextMeasure;

    impl TextMeasure for JsTextMeasure {
        fn width(&self, text: &str, font: &Font) -> f32 {
            if text.is_empty() || !font.size.is_finite() || font.size <= 0.0 {
                return 0.0;
            }
            let css = font_css(&font.family, font.size, font.weight, font.italic);
            CACHE.with(|c| {
                c.borrow_mut().get_or_measure(&css, text, |css, text| {
                    let w = measure_text_width(css, text);
                    if w.is_finite() { w as f32 } else { 0.0 }
                })
            })
        }
    }

    /// Width of `text` through `JsTextMeasure`, for the browser spec.
    #[cfg(feature = "fixtures")]
    #[wasm_bindgen]
    pub fn fixture_text_width(
        family: &str,
        size: f32,
        weight: u16,
        italic: bool,
        text: &str,
    ) -> f32 {
        let font = Font {
            family: family.to_string(),
            size,
            weight,
            italic,
        };
        JsTextMeasure.width(text, &font)
    }
}

#[cfg(target_arch = "wasm32")]
#[allow(unused_imports)]
pub use js::JsTextMeasure;
#[cfg(all(target_arch = "wasm32", feature = "fixtures"))]
pub use js::fixture_text_width;

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn font_css_format() {
        assert_eq!(font_css("serif", 12.0, 400, false), "400 12px serif");
        assert_eq!(
            font_css("monospace", 11.5, 700, true),
            "italic 700 11.5px monospace"
        );
        assert_eq!(
            font_css("system-ui, \"Segoe UI\", sans-serif", 14.0, 600, false),
            "600 14px system-ui, \"Segoe UI\", sans-serif"
        );
    }

    #[test]
    fn repeated_measures_hit_the_cache() {
        let calls = Cell::new(0);
        let mut cache = WidthCache::default();
        let measure = |c: &mut WidthCache, text: &str| {
            c.get_or_measure("400 12px a", text, |_, t| {
                calls.set(calls.get() + 1);
                t.len() as f32
            })
        };
        assert_eq!(measure(&mut cache, "abc"), 3.0);
        assert_eq!(measure(&mut cache, "abc"), 3.0);
        assert_eq!(calls.get(), 1);
        assert_eq!(measure(&mut cache, "abcd"), 4.0);
        assert_eq!(calls.get(), 2);
        // Same text in another font is a different key.
        cache.get_or_measure("700 12px a", "abc", |_, _| {
            calls.set(calls.get() + 1);
            9.0
        });
        assert_eq!(calls.get(), 3);
    }

    #[test]
    fn cache_clears_when_full_then_keeps_the_new_entry() {
        let mut cache = WidthCache::default();
        for i in 0..CACHE_CAP {
            cache.get_or_measure("f", &i.to_string(), |_, _| 1.0);
        }
        assert_eq!(cache.len(), CACHE_CAP);
        // A hit does not clear.
        cache.get_or_measure("f", "0", |_, _| unreachable!());
        assert_eq!(cache.len(), CACHE_CAP);
        // The next miss clears first, then inserts.
        cache.get_or_measure("f", "new", |_, _| 2.0);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get_or_measure("f", "new", |_, _| unreachable!()), 2.0);
    }

    #[test]
    fn invalidate_clears_the_shared_cache() {
        CACHE.with(|c| c.borrow_mut().get_or_measure("f", "x", |_, _| 1.0));
        assert_eq!(CACHE.with(|c| c.borrow().len()), 1);
        text_measure_invalidate();
        assert_eq!(CACHE.with(|c| c.borrow().len()), 0);
    }
}
