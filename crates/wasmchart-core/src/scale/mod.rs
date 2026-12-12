//! Scales and tick generation.
//!
//! [`LinearScale`] and [`LogScale`] (base 10) map data values to CSS pixels and
//! produce "nice" ticks with `en-US` labels. The tick algorithm is a literal
//! port of d3 (`d3-array` `ticks`/`nice`, `d3-scale` `scaleLog`), so d3 output
//! is the reference for the committed fixtures in `tests/fixtures/scale/`.

pub mod band;
mod format;
mod linear;
mod log;
mod ticks;
mod time;

pub use band::BandScale;
pub use format::format_ticks;
pub use linear::LinearScale;
pub use log::LogScale;
#[cfg(not(target_arch = "wasm32"))]
pub use time::NativeLocal;
pub use time::{FixedOffset, TimeScale, TimeZone, Utc};

/// A tick position in data units with its display label.
///
/// Log scales leave the label empty (`""`) on ticks that are too dense to
/// label; the tick stays in the list so a renderer can still draw a gridline.
#[derive(Debug, Clone, PartialEq)]
pub struct Tick {
    pub value: f64,
    pub label: String,
}

/// Why a scale could not be built.
#[derive(Debug, Clone, PartialEq)]
pub enum ScaleError {
    /// A domain bound is NaN or infinite.
    NonFiniteDomain,
    /// A log domain has a bound that is zero or negative.
    NonPositiveLogDomain,
}

/// A scale from a continuous data domain to a pixel range.
///
/// The domain is in data units, the range in CSS pixels. The range may be
/// reversed (a y axis uses `[height, 0]`) and so may the domain.
pub trait ContinuousScale {
    /// The data domain as given (or as widened by [`nice`](Self::nice)).
    fn domain(&self) -> [f64; 2];
    /// The pixel range as given.
    fn range(&self) -> [f64; 2];
    /// Data value to pixel. NaN in gives NaN out; values outside the domain
    /// extrapolate (no clamping). A degenerate domain maps to the range midpoint.
    fn map(&self, v: f64) -> f64;
    /// Pixel to data value, the inverse of [`map`](Self::map).
    fn invert(&self, px: f64) -> f64;
    /// About `count` ticks inside the domain (inclusive), always ascending.
    /// `count == 0` returns no ticks.
    fn ticks(&self, count: usize) -> Vec<Tick>;
    /// `v` as a tooltip shows it: like a tick label of this scale at `count` ticks, with up to
    /// two more decimals. Time scales use the finest format of their tick labels.
    fn format_value(&self, v: f64, count: usize) -> String {
        let values: Vec<f64> = self.ticks(count).iter().map(|t| t.value).collect();
        let step = values
            .windows(2)
            .map(|w| w[1] - w[0])
            .filter(|d| *d > 0.0)
            .fold(None, |m: Option<f64>, d| Some(m.map_or(d, |m| m.min(d))));
        format::format_value(v, step)
    }
    /// A copy whose domain is extended to tick boundaries, keeping its orientation.
    fn nice(&self, count: usize) -> Self
    where
        Self: Sized;
}
