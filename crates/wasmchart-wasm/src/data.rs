//! Data ingest across the wasm boundary: `DataSetBuilder` receives columns from the TS API
//! (WART-56) and builds a `wasmchart_core::data::DataSet`.

use wasm_bindgen::prelude::*;
use wasmchart_core::data::{Column, DataSet};
use wasmchart_core::error::SpecError;

/// An opaque, owned `DataSet`. WART-28 hands handles to a chart.
#[wasm_bindgen]
pub struct DataSetHandle {
    data: DataSet,
}

#[wasm_bindgen]
impl DataSetHandle {
    /// Number of rows (0 with no columns).
    #[allow(clippy::len_without_is_empty)]
    pub fn len(&self) -> usize {
        self.data.len()
    }

    /// Column names in insertion order.
    pub fn names(&self) -> Vec<String> {
        self.data.names().map(str::to_string).collect()
    }
}

impl DataSetHandle {
    /// The dataset, for Rust-side fixtures and for the chart (WART-12, WART-28).
    #[allow(dead_code)]
    pub(crate) fn as_dataset(&self) -> &DataSet {
        &self.data
    }
}

/// Collects columns, then checks them together in `finish`.
#[wasm_bindgen]
pub struct DataSetBuilder {
    path: String,
    cols: Vec<(String, Column)>,
}

#[wasm_bindgen]
impl DataSetBuilder {
    /// Starts a builder; `path` prefixes the paths of its errors (for example `series[1].data`).
    #[wasm_bindgen(constructor)]
    pub fn new(path: String) -> DataSetBuilder {
        DataSetBuilder {
            path,
            cols: Vec::new(),
        }
    }

    /// Adds a number column. The `Box<[f64]>` argument is the single copy into wasm memory.
    pub fn add_f64(&mut self, name: String, values: Box<[f64]>) {
        self.cols.push((name, Column::F64(values.into_vec())));
    }

    /// Adds a time column of epoch milliseconds (NaN for an invalid date).
    pub fn add_time(&mut self, name: String, values: Box<[f64]>) {
        self.cols.push((name, Column::Time(values.into_vec())));
    }

    /// Adds a string column from a JS array of `string | null`.
    pub fn add_str(&mut self, name: String, values: Vec<JsValue>) -> Result<(), JsValue> {
        let mut out = Vec::with_capacity(values.len());
        for v in &values {
            if v.is_null() || v.is_undefined() {
                out.push(None);
            } else if let Some(s) = v.as_string() {
                out.push(Some(s));
            } else {
                return Err(error_object(&SpecError::new(
                    join_path(&self.path, &name),
                    "expected string or null",
                )));
            }
        }
        self.cols.push((name, Column::Str(out)));
        Ok(())
    }

    /// Builds the dataset. The error is a plain `{ path, message }` object.
    pub fn finish(self) -> Result<DataSetHandle, JsValue> {
        self.build().map_err(|e| error_object(&e))
    }
}

impl DataSetBuilder {
    fn build(self) -> Result<DataSetHandle, SpecError> {
        DataSet::from_columns(&self.path, self.cols).map(|data| DataSetHandle { data })
    }
}

fn join_path(path: &str, name: &str) -> String {
    if path.is_empty() {
        name.to_string()
    } else {
        format!("{path}.{name}")
    }
}

/// `{ path, message }` as a plain JS object.
pub(crate) fn error_object(e: &SpecError) -> JsValue {
    let obj = js_sys::Object::new();
    // Setting a property on a fresh plain object cannot fail.
    let _ = js_sys::Reflect::set(&obj, &"path".into(), &e.path.as_str().into());
    let _ = js_sys::Reflect::set(&obj, &"message".into(), &e.message.as_str().into());
    obj.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_columns_in_order() {
        let mut b = DataSetBuilder::new("data".into());
        b.add_time("t".into(), vec![1.0, 2.0].into());
        b.add_f64("y".into(), vec![3.0, f64::NAN].into());
        let h = b.build().unwrap();
        assert_eq!(h.len(), 2);
        assert_eq!(h.names(), ["t", "y"]);
        assert_eq!(h.as_dataset().f64("t"), Some(&[1.0, 2.0][..]));
    }

    #[test]
    fn no_columns_is_empty() {
        let h = DataSetBuilder::new(String::new()).build().unwrap();
        assert_eq!(h.len(), 0);
        assert!(h.names().is_empty());
    }

    #[test]
    fn length_mismatch_names_the_column() {
        let mut b = DataSetBuilder::new("series[1].data".into());
        b.add_f64("t".into(), vec![0.0; 100].into());
        b.add_f64("ms".into(), vec![0.0; 99].into());
        let e = b.build().err().unwrap();
        assert_eq!(e.path, "series[1].data.ms");
        assert_eq!(e.message, "length 99, expected 100");
    }

    #[test]
    fn joins_paths() {
        assert_eq!(join_path("", "a"), "a");
        assert_eq!(join_path("data", "a"), "data.a");
    }
}
