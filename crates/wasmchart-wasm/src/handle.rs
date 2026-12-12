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
use wasmchart_core::scene::{Scene, Size};
use wasmchart_core::theme::Theme;
use wasmchart_render::Renderer;

use crate::DataSetHandle;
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
    datasets: Vec<DataSet>,
    built: Option<Box<dyn BuiltChart>>,
}

impl Handle {
    /// A handle that draws through `renderer`; size 0×0 until `set_size`.
    pub(crate) fn from_renderer(renderer: PackageRenderer) -> Handle {
        Handle {
            renderer,
            size: Size { w: 0.0, h: 0.0 },
            dpr: 1.0,
            datasets: Vec::new(),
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
        let built = build_in_zone::<K>(
            value,
            self.datasets.clone(),
            self.size,
            &JsTextMeasure,
            |ms| JsLocal.offset_ms(ms),
        )
        .map_err(|e| match e {
            ChartError::Spec(e) => error_object(&e),
            ChartError::Internal(m) => error_object(&SpecError::new("", m)),
        })?;
        self.built = Some(Box::new(built));
        Ok(())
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

    /// Takes the datasets, replacing any set before. The chart keeps its own copies so a later
    /// build can use them again.
    pub fn set_datasets(&mut self, sets: Vec<DataSetHandle>) {
        self.datasets = sets.iter().map(|h| h.as_dataset().clone()).collect();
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
