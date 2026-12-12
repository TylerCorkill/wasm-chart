//! The chart handle shared by `canvas.wasm` and `gpu.wasm` (WART-28).
//!
//! One handle per chart: the package's renderer on the chart's canvas, the chart's size, its
//! datasets and the built chart. The canvas and gpu builds differ only in the renderer type and
//! in how the handle is created (`canvas.rs`, `gpu.rs`); every method here reaches the renderer
//! through the `Renderer` trait (X18). Per-chart exports (`charts.rs`) take `&mut Handle` and
//! call `Handle::build::<K>()`.

use wasm_bindgen::prelude::*;
use wasmchart_core::charts::{BuiltChart, ChartError, ChartKind, build_in_zone};
use wasmchart_core::data::DataSet;
use wasmchart_core::error::SpecError;
use wasmchart_core::scale::TimeZone;
use wasmchart_core::scene::{Pt, Scene, Size};
use wasmchart_core::text::TextMeasure;
use wasmchart_core::theme::Theme;
use wasmchart_render::{Renderer, SvgOptions};

use crate::DataSetHandle;
use crate::counters::{Counter, bump, live};
use crate::data::error_object;
use crate::text::JsTextMeasure;
use crate::zone::JsLocal;

#[cfg(feature = "canvas")]
pub(crate) type PackageRenderer = wasmchart_render::canvas::CanvasRenderer;
#[cfg(feature = "gpu")]
pub(crate) type PackageRenderer = wasmchart_render::gpu::GpuRenderer;

/// One chart on one canvas.
#[wasm_bindgen]
pub struct Handle {
    pub(crate) renderer: PackageRenderer,
    size: Size,
    dpr: f32,
    /// The datasets before the first build; after it the built chart owns them.
    datasets: Vec<DataSet>,
    /// Datasets handed to `replace_dataset` (or released), not yet validated against a spec:
    /// `apply_spec` commits them on success and drops them on failure. The flag says whether
    /// the entry came from an ingest (counted) or only frees a slot.
    pending: Vec<(usize, DataSet, bool)>,
    built: Option<Box<dyn BuiltChart>>,
}

#[cfg(feature = "fixtures")]
thread_local! {
    static FIXED_METRICS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Test-only (X15): measures text with the deterministic Helvetica metrics the native
/// snapshots use, instead of the browser's fonts, so `to_svg` equals a native snapshot.
#[cfg(feature = "fixtures")]
#[wasm_bindgen]
pub fn fixture_use_fixed_metrics(on: bool) {
    FIXED_METRICS.with(|f| f.set(on));
}

/// Runs `f` with the text measurer: the browser's, or the fixed one in the test build when asked.
fn with_measure<R>(f: impl FnOnce(&dyn TextMeasure) -> R) -> R {
    #[cfg(feature = "fixtures")]
    if FIXED_METRICS.with(std::cell::Cell::get) {
        return f(&wasmchart_core::text::FixedMetrics);
    }
    f(&JsTextMeasure)
}

impl Drop for Handle {
    fn drop(&mut self) {
        live(-1);
    }
}

impl Handle {
    /// A handle that draws through `renderer`; size 0×0 until `set_size`.
    pub(crate) fn from_renderer(renderer: PackageRenderer) -> Handle {
        live(1);
        Handle {
            renderer,
            size: Size { w: 0.0, h: 0.0 },
            dpr: 1.0,
            datasets: Vec::new(),
            pending: Vec::new(),
            built: None,
        }
    }

    /// Builds chart kind `K` from `spec` (a JS value, converted through `serde_json` so the
    /// error text is the one native tests see) and the stored datasets at the stored size. On
    /// success the built chart replaces the previous one; on failure the previous one stays and
    /// the error is a plain `{ path, message }` object.
    pub fn build<K: ChartKind + 'static>(&mut self, spec: JsValue) -> Result<(), JsValue> {
        #[cfg(feature = "fixtures")]
        crate::bench::count_build();
        let value: serde_json::Value = serde_wasm_bindgen::from_value(spec)
            .map_err(|e| error_object(&SpecError::new("", e.to_string())))?;
        let built = with_measure(|measure| {
            build_in_zone::<K>(value, self.datasets.clone(), self.size, measure, |ms| {
                JsLocal.offset_ms(ms)
            })
        })
        .map_err(chart_error)?;
        self.built = Some(Box::new(built));
        self.datasets = Vec::new();
        self.pending.clear();
        bump(Counter::Parse);
        bump(Counter::Transform);
        bump(Counter::Layout);
        bump(Counter::Marks);
        Ok(())
    }

    /// Re-enters the built chart at stage `from` with the pending datasets. Nothing is committed
    /// unless the spec validates and the chart is rebuilt: on failure the old datasets, spec and
    /// scene stay.
    fn apply(&mut self, spec: JsValue, from: u8, count_parse: bool) -> Result<(), JsValue> {
        let pending = std::mem::take(&mut self.pending);
        let value: serde_json::Value = serde_wasm_bindgen::from_value(spec)
            .map_err(|e| error_object(&SpecError::new("", e.to_string())))?;
        let Some(built) = self.built.as_mut() else {
            return Err(error_object(&SpecError::new("", "no chart has been built")));
        };
        let mut data = built.data().to_vec();
        let ingested = pending.iter().any(|(_, _, counted)| *counted);
        for (slot, ds, _) in pending {
            if slot >= data.len() {
                data.resize(slot + 1, DataSet::empty());
            }
            data[slot] = ds;
        }
        let ran = with_measure(|measure| built.reenter(value, data, from, self.size, measure))
            .map_err(chart_error)?;
        if count_parse {
            bump(Counter::Parse);
        }
        if ingested {
            bump(Counter::Ingest);
        }
        if ran.transform {
            bump(Counter::Transform);
        }
        if ran.layout {
            bump(Counter::Layout);
        }
        if ran.marks {
            bump(Counter::Marks);
        }
        Ok(())
    }
}

/// A chart error as the plain `{ path, message }` object JS expects.
fn chart_error(e: ChartError) -> JsValue {
    match e {
        ChartError::Spec(e) => error_object(&e),
        ChartError::Internal(m) => error_object(&SpecError::new("", m)),
    }
}

#[wasm_bindgen]
impl Handle {
    /// Sets the chart's CSS size and the device pixel ratio. Not validated: JS passes
    /// `clientWidth`, `clientHeight` and `devicePixelRatio`.
    pub fn set_size(&mut self, css_w: f32, css_h: f32, dpr: f32) {
        self.size = Size { w: css_w, h: css_h };
        self.dpr = dpr;
    }

    /// Sets a new CSS size and device pixel ratio on a built chart and lays it out again
    /// (stages 6 and 7; the data and the transform are kept). Does not draw: `render` does,
    /// and sizes the backing store from these values. Not validated, like `set_size`.
    pub fn resize(&mut self, css_w: f32, css_h: f32, dpr: f32) {
        self.size = Size { w: css_w, h: css_h };
        self.dpr = dpr;
        if let Some(built) = self.built.as_mut() {
            with_measure(|measure| built.relayout(self.size, measure));
            bump(Counter::Layout);
            bump(Counter::Marks);
        }
    }

    /// Takes the datasets, replacing any set before. The chart keeps its own copies so a later
    /// build can use them again.
    pub fn set_datasets(&mut self, sets: Vec<DataSetHandle>) {
        if !sets.is_empty() {
            bump(Counter::Ingest);
        }
        self.datasets = sets.iter().map(|h| h.as_dataset().clone()).collect();
    }

    /// Offers `ds` as the dataset of `slot` (a `{ $data: slot }` in the spec). It takes effect
    /// only when the next `apply_spec` succeeds, which validates the spec against it first; a
    /// failed `apply_spec` drops it. A slot past the end grows the list.
    pub fn replace_dataset(&mut self, slot: u32, ds: DataSetHandle) {
        self.pending
            .push((slot as usize, ds.as_dataset().clone(), true));
    }

    /// Empties the dataset of `slot`, which no spec refers to any more, to free its memory;
    /// like `replace_dataset`, it takes effect with the next successful `apply_spec`.
    pub fn release_dataset(&mut self, slot: u32) {
        self.pending.push((slot as usize, DataSet::empty(), false));
    }

    /// Re-enters the built chart at stage `from` (2 to 7) with `spec`, a slotted spec (data
    /// replaced by `{ $data: slot }`). The spec is validated first, whatever `from` is. Throws
    /// `{ path, message }` and changes nothing when it is invalid. Counts as a `parse`.
    pub fn apply_spec(&mut self, spec: JsValue, from: u8) -> Result<(), JsValue> {
        self.apply(spec, from, true)
    }

    /// Like `apply_spec`, without counting a `parse`: for `setData`, which keeps the spec.
    pub fn apply_spec_uncounted(&mut self, spec: JsValue, from: u8) -> Result<(), JsValue> {
        self.apply(spec, from, false)
    }

    /// The built chart as an SVG document (WART-39 makes it public); a blank chart before a build.
    pub fn to_svg(&self) -> String {
        match &self.built {
            Some(built) => wasmchart_render::render_svg(built.scene(), &SvgOptions::default()),
            None => {
                let blank = Scene::new(self.size, Theme::light().background);
                wasmchart_render::render_svg(&blank, &SvgOptions::default())
            }
        }
    }

    /// What the pointer at (`x_css`, `y_css`), canvas-relative CSS px, is over (WART-38): `null`
    /// for nothing, before a build and outside the plot rect; else `{ kind: 'line', primary,
    /// xIsTime, items }` or `{ kind: 'histogram', xIsTime, items }`.
    pub fn hit_test(&self, x_css: f32, y_css: f32) -> JsValue {
        let hit = self
            .built
            .as_ref()
            .and_then(|b| b.hit(Pt { x: x_css, y: y_css }));
        match hit {
            Some(h) => {
                let ser = serde_wasm_bindgen::Serializer::json_compatible();
                serde::Serialize::serialize(&h, &ser).unwrap_or(JsValue::NULL)
            }
            None => JsValue::NULL,
        }
    }

    /// An x value as a tooltip shows it (like an x tick label, up to two more decimals).
    pub fn format_x(&self, v: f64) -> String {
        self.built
            .as_ref()
            .map_or_else(String::new, |b| b.format_x(v))
    }

    /// A y value as a tooltip shows it.
    pub fn format_y(&self, v: f64) -> String {
        self.built
            .as_ref()
            .map_or_else(String::new, |b| b.format_y(v))
    }

    /// The warnings of the last successful build as `{ code, path, message }`; empty before one.
    pub fn warnings(&self) -> JsValue {
        let list = js_sys::Array::new();
        for w in self.built.as_ref().map_or(&[][..], |b| b.warnings()) {
            let obj = js_sys::Object::new();
            let set = |k: &str, v: &str| {
                // Setting a property on a fresh plain object cannot fail.
                let _ = js_sys::Reflect::set(&obj, &k.into(), &v.into());
            };
            set("code", w.code);
            set("path", &w.path);
            set("message", &w.message);
            list.push(&obj);
        }
        list.into()
    }

    /// Draws the built chart; before a build, clears to the light background.
    pub fn render(&mut self) -> Result<(), JsError> {
        bump(Counter::Render);
        match &self.built {
            Some(built) => self.renderer.render(built.scene(), self.size, self.dpr),
            None => {
                let blank = Scene::new(self.size, Theme::light().background);
                self.renderer.render(&blank, self.size, self.dpr);
            }
        }
        Ok(())
    }

    /// The built scene as JSON, `"null"` before a build. Test-only (X15).
    #[cfg(feature = "fixtures")]
    pub fn scene_json(&self) -> String {
        self.built
            .as_ref()
            .map_or_else(|| "null".to_string(), |b| b.scene().to_json())
    }
}
