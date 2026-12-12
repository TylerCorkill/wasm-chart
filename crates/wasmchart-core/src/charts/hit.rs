//! What a pointer position hits (WART-38): the context a chart's `hit` reads and the result it
//! returns. The result is plain data; the wasm handle turns it into a JS object.

use serde::Serialize;

use crate::scale::ContinuousScale;
use crate::scene::{Color, Rect};
use crate::theme::Theme;

/// What `hit` needs, like `MarkCtx`: the plot rect, the scales and the theme.
pub struct HitCtx<'a> {
    /// The plot rect in CSS px; the pointer is always inside it.
    pub plot: Rect,
    /// The x scale.
    pub x: &'a dyn ContinuousScale,
    /// The y scale.
    pub y: &'a dyn ContinuousScale,
    /// The chart's theme.
    pub theme: &'a Theme,
}

/// The data under the pointer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum HitResult {
    /// A line chart: one item per series at the nearest x.
    Line(LineHit),
    /// A histogram: the bin under the pointer.
    Histogram(HistogramHit),
}

/// A line chart hit.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineHit {
    /// Index into `items` of the item whose vertex is nearest the pointer's y.
    pub primary: u32,
    /// The x values are epoch milliseconds.
    pub x_is_time: bool,
    /// Every series with a point at the winning x, in series order.
    pub items: Vec<LineItem>,
}

/// One series' point at the winning x.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineItem {
    /// Index of the series in the spec.
    pub series_index: u32,
    /// The user's original input row (X10).
    pub index: u32,
    /// Data x.
    pub x: f64,
    /// Data y.
    pub y: f64,
    /// Vertex in CSS px.
    pub px: f64,
    /// Vertex in CSS px.
    pub py: f64,
    /// The series colour as a CSS colour.
    pub color: String,
}

/// A histogram hit.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistogramHit {
    /// Always false: histogram x values are numbers.
    pub x_is_time: bool,
    /// The bin under the pointer (one item).
    pub items: Vec<BinItem>,
}

/// One histogram bin.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinItem {
    /// Bin index.
    pub index: u32,
    /// Lower edge.
    pub x0: f64,
    /// Upper edge.
    pub x1: f64,
    /// Values in the bin.
    pub count: f64,
    /// The normalised y value (count, density or percent).
    pub value: f64,
    /// Top-centre of the bin in CSS px (the baseline when empty).
    pub px: f64,
    /// Top-centre of the bin in CSS px (the baseline when empty).
    pub py: f64,
    /// The last bin, whose upper edge is included.
    pub last: bool,
}

/// `#rrggbb`, or `rgba(...)` when the colour is not opaque.
pub(crate) fn css_color(c: Color) -> String {
    if c.a == 255 {
        format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b)
    } else {
        format!(
            "rgba({}, {}, {}, {:.3})",
            c.r,
            c.g,
            c.b,
            f64::from(c.a) / 255.0
        )
    }
}
