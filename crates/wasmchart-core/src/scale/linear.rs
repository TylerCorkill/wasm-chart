//! Linear scale with d3's 1-2-5 ticks.

use super::format::{format_shortest, format_ticks};
use super::ticks::{nice_linear, tick_step, ticks};
use super::{ContinuousScale, ScaleError, Tick};

/// A linear scale from a data domain to a pixel range.
///
/// ```
/// use wasmchart_core::scale::{ContinuousScale, LinearScale};
/// let y = LinearScale::new([0.0, 100.0], [200.0, 0.0]).unwrap();
/// assert_eq!(y.map(25.0), 150.0);
/// let labels: Vec<_> = y.ticks(5).into_iter().map(|t| t.label).collect();
/// assert_eq!(labels, ["0", "20", "40", "60", "80", "100"]);
/// ```
///
/// A reversed domain (`[10, 0]`) works; `ticks()` is always ascending. A
/// degenerate domain `[v, v]` maps everything to the range midpoint.
#[derive(Debug, Clone, PartialEq)]
pub struct LinearScale {
    domain: [f64; 2],
    range: [f64; 2],
}

impl LinearScale {
    /// Build a scale; fails when a domain bound is not finite.
    pub fn new(domain: [f64; 2], range: [f64; 2]) -> Result<Self, ScaleError> {
        if !domain[0].is_finite() || !domain[1].is_finite() {
            return Err(ScaleError::NonFiniteDomain);
        }
        Ok(Self { domain, range })
    }

    fn bounds(&self) -> (f64, f64) {
        (
            self.domain[0].min(self.domain[1]),
            self.domain[0].max(self.domain[1]),
        )
    }
}

impl ContinuousScale for LinearScale {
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
        if count == 0 || !lo.is_finite() || !hi.is_finite() {
            return Vec::new();
        }
        if lo == hi {
            return vec![Tick {
                value: lo,
                label: format_shortest(lo),
            }];
        }
        let n = count as f64;
        let values = ticks(lo, hi, n);
        let labels = format_ticks(&values, tick_step(lo, hi, n));
        values
            .into_iter()
            .zip(labels)
            .map(|(value, label)| Tick { value, label })
            .collect()
    }

    fn nice(&self, count: usize) -> Self {
        let (lo, hi) = self.bounds();
        let reversed = self.domain[1] < self.domain[0];
        let n = count as f64;
        let (mut lo, mut hi) = (lo, hi);
        if lo == hi {
            // Author choice (d3 leaves a degenerate domain alone): widen first.
            (lo, hi) = if lo == 0.0 {
                (-1.0, 1.0)
            } else {
                (lo - lo.abs() / 10.0, hi + hi.abs() / 10.0)
            };
        }
        if count > 0
            && let Some((a, b)) = nice_linear(lo, hi, n)
        {
            (lo, hi) = (a, b);
        }
        Self {
            domain: if reversed { [hi, lo] } else { [lo, hi] },
            range: self.range,
        }
    }
}
