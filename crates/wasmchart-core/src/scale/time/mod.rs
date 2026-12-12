//! Time scale: epoch milliseconds to pixels, with calendar ticks and short date labels.
//!
//! The domain is epoch milliseconds (UTC instants) and the range CSS pixels; `map` is
//! linear in milliseconds. Ticks sit on calendar boundaries (midnight, the 1st of a
//! month, Jan 1) chosen exactly as d3-scale's `scaleTime` does, and labels follow d3's
//! multi-scale English format with a 12-hour clock (see [`format`]).
//!
//! # Local time, UTC and daylight saving
//!
//! Calendar boundaries are found in the *local* fields of a [`TimeZone`]: the zone's
//! offset is added to the instant, the calendar arithmetic runs on those fields, and
//! the result is converted back to a UTC instant using the offset at the candidate
//! instant. The charts' default is the viewer's local zone ([`NativeLocal`] natively,
//! `JsLocal` in the browser); `utc: true` selects [`Utc`]. Around a daylight-saving
//! change a local midnight that does not exist moves forward to the first valid
//! instant, and one that happens twice uses the earlier instant. Hour, minute and
//! second ticks advance in real elapsed time, so the repeated hour of a fall-back day
//! yields two ticks, as in d3. Weeks start on Sunday.

mod format;
mod intervals;
mod zone;

use super::{ContinuousScale, ScaleError, Tick};
use intervals::Interval;

#[cfg(not(target_arch = "wasm32"))]
pub use zone::NativeLocal;
pub use zone::{FixedOffset, TimeZone, Utc};

/// Largest magnitude of a JavaScript `Date`, in ms.
const MAX_MS: f64 = 8.64e15;

/// A time scale in the zone `Z`.
///
/// ```
/// use wasmchart_core::scale::{ContinuousScale, TimeScale, Utc};
/// // 2026-01-01T00:00Z to 2026-01-02T00:00Z over 100 px.
/// let t = TimeScale::new([1_767_225_600_000.0, 1_767_312_000_000.0], [0.0, 100.0], Utc).unwrap();
/// let labels: Vec<_> = t.ticks(4).into_iter().map(|t| t.label).collect();
/// assert_eq!(labels, ["2026", "06 AM", "12 PM", "06 PM", "Fri 02"]);
/// ```
///
/// `ticks()` is ascending, also for a reversed domain; a degenerate domain `[t, t]`
/// has no ticks and maps everything to the range midpoint.
#[derive(Debug, Clone, PartialEq)]
pub struct TimeScale<Z: TimeZone + Clone> {
    domain: [f64; 2],
    range: [f64; 2],
    zone: Z,
}

impl<Z: TimeZone + Clone> TimeScale<Z> {
    /// Build a scale; fails when a domain bound is not finite or lies outside the
    /// `Date` range (±8.64e15 ms).
    pub fn new(domain_ms: [f64; 2], range: [f64; 2], zone: Z) -> Result<Self, ScaleError> {
        if domain_ms.iter().any(|v| !v.is_finite() || v.abs() > MAX_MS) {
            return Err(ScaleError::NonFiniteDomain);
        }
        Ok(Self {
            domain: domain_ms,
            range,
            zone,
        })
    }

    fn bounds(&self) -> (f64, f64) {
        (
            self.domain[0].min(self.domain[1]),
            self.domain[0].max(self.domain[1]),
        )
    }
}

impl<Z: TimeZone + Clone> ContinuousScale for TimeScale<Z> {
    fn domain(&self) -> [f64; 2] {
        self.domain
    }

    fn range(&self) -> [f64; 2] {
        self.range
    }

    fn map(&self, v: f64) -> f64 {
        let [d0, d1] = self.domain;
        let [r0, r1] = self.range;
        let t = if d1 - d0 == 0.0 {
            0.5
        } else {
            (v - d0) / (d1 - d0)
        };
        r0 * (1.0 - t) + r1 * t
    }

    fn invert(&self, px: f64) -> f64 {
        let [d0, d1] = self.domain;
        let [r0, r1] = self.range;
        if d1 - d0 == 0.0 {
            return d0;
        }
        let t = if r1 - r0 == 0.0 {
            0.5
        } else {
            (px - r0) / (r1 - r0)
        };
        d0 * (1.0 - t) + d1 * t
    }

    fn ticks(&self, count: usize) -> Vec<Tick> {
        let (lo, hi) = self.bounds();
        if lo == hi {
            return Vec::new();
        }
        let Some(interval) = Interval::pick(lo, hi, count) else {
            return Vec::new();
        };
        interval
            .range(&self.zone, lo, hi)
            .into_iter()
            .map(|value| Tick {
                value,
                label: format::format_tick(&self.zone, value),
            })
            .collect()
    }

    /// A tick's own label when `v` is a tick; else `v` in the format of the finest tick label.
    fn format_value(&self, v: f64, count: usize) -> String {
        let ticks = self.ticks(count);
        if let Some(t) = ticks.iter().find(|t| t.value == v) {
            return t.label.clone();
        }
        match ticks
            .iter()
            .map(|t| format::tick_level(&self.zone, t.value))
            .min()
        {
            Some(level) => format::format_at(&self.zone, v, level),
            None => format::format_tick(&self.zone, v),
        }
    }

    fn nice(&self, count: usize) -> Self {
        let (lo, hi) = self.bounds();
        let reversed = self.domain[1] < self.domain[0];
        let (lo, hi) = if lo == hi {
            // Author choice (d3 leaves a degenerate domain alone): widen by a second.
            (lo - 1000.0, hi + 1000.0)
        } else if let Some(i) = Interval::pick(lo, hi, count) {
            (i.floor(&self.zone, lo), i.ceil(&self.zone, hi))
        } else {
            (lo, hi)
        };
        Self {
            domain: if reversed { [hi, lo] } else { [lo, hi] },
            range: self.range,
            zone: self.zone.clone(),
        }
    }
}
