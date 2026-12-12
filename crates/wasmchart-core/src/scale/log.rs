//! Base-10 log scale, a port of d3-scale's `scaleLog`.

use super::format::{format_shortest, format_ticks};
use super::ticks::{js_round, pow10f, tick_step, ticks};
use super::{ContinuousScale, ScaleError, Tick};

const BASE: f64 = 10.0;

/// A base-10 log scale from a positive data domain to a pixel range.
///
/// Ticks are powers of ten, plus the 2-9 multiples when the domain spans fewer
/// than `count` decades. Ticks too dense to label keep an empty label (`""`)
/// by d3's rule, so a renderer can still draw them as unlabelled gridlines.
/// `map(v <= 0)` is NaN; `nice` ignores `count` and rounds to whole decades.
///
/// ```
/// use wasmchart_core::scale::{ContinuousScale, LogScale};
/// let x = LogScale::new([1.0, 1000.0], [0.0, 300.0]).unwrap();
/// assert!((x.map(10.0) - 100.0).abs() < 1e-9);
/// assert!(x.map(0.0).is_nan());
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct LogScale {
    domain: [f64; 2],
    range: [f64; 2],
}

impl LogScale {
    /// Build a scale; `NonFiniteDomain` is checked before `NonPositiveLogDomain`.
    pub fn new(domain: [f64; 2], range: [f64; 2]) -> Result<Self, ScaleError> {
        if !domain[0].is_finite() || !domain[1].is_finite() {
            return Err(ScaleError::NonFiniteDomain);
        }
        if domain[0] <= 0.0 || domain[1] <= 0.0 {
            return Err(ScaleError::NonPositiveLogDomain);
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

/// d3's tick values for `[u, v]` (u < v), and the linear step when d3 fell back
/// to linear ticks.
fn tick_values(u: f64, v: f64, count: f64) -> (Vec<f64>, Option<f64>) {
    let (mut i, mut j) = (u.log10(), v.log10());
    if j - i < count {
        i = i.floor();
        j = j.ceil();
        let mut z = Vec::new();
        while i <= j {
            for k in 1..10 {
                let k = f64::from(k);
                let t = if i < 0.0 {
                    k / pow10f(-i)
                } else {
                    k * pow10f(i)
                };
                if t < u {
                    continue;
                }
                if t > v {
                    break;
                }
                z.push(t);
            }
            i += 1.0;
        }
        if (z.len() * 2) as f64 >= count {
            return (z, None);
        }
        (ticks(u, v, count), Some(tick_step(u, v, count)))
    } else {
        (
            ticks(i, j, (j - i).min(count))
                .into_iter()
                .map(pow10f)
                .collect(),
            None,
        )
    }
}

/// d3's `tickFormat` rule: is this tick labelled at all?
fn labelled(d: f64, k: f64) -> bool {
    let mut i = d / pow10f(js_round(d.log10()));
    if i * BASE < BASE - 0.5 {
        i *= BASE;
    }
    i <= k
}

impl ContinuousScale for LogScale {
    fn domain(&self) -> [f64; 2] {
        self.domain
    }

    fn range(&self) -> [f64; 2] {
        self.range
    }

    fn map(&self, v: f64) -> f64 {
        let [d0, d1] = self.domain;
        let [r0, r1] = self.range;
        if d0 == d1 {
            return (r0 + r1) / 2.0;
        }
        if v.is_nan() || v <= 0.0 {
            return f64::NAN;
        }
        let (l0, l1) = (d0.log10(), d1.log10());
        let t = (v.log10() - l0) / (l1 - l0);
        r0 * (1.0 - t) + r1 * t
    }

    fn invert(&self, px: f64) -> f64 {
        let [d0, d1] = self.domain;
        let [r0, r1] = self.range;
        if d0 == d1 {
            return d0;
        }
        let t = if r1 - r0 == 0.0 {
            0.5
        } else {
            (px - r0) / (r1 - r0)
        };
        let (l0, l1) = (d0.log10(), d1.log10());
        10f64.powf(l0 * (1.0 - t) + l1 * t)
    }

    fn ticks(&self, count: usize) -> Vec<Tick> {
        let (u, v) = self.bounds();
        if count == 0 || !u.is_finite() || !v.is_finite() {
            return Vec::new();
        }
        if u == v {
            return vec![Tick {
                value: u,
                label: format_shortest(u),
            }];
        }
        let n = count as f64;
        let (values, fallback) = tick_values(u, v, n);
        if let Some(step) = fallback {
            // Linear fallback: every tick is labelled, using the real step.
            let labels = format_ticks(&values, step);
            return values
                .into_iter()
                .zip(labels)
                .map(|(value, label)| Tick { value, label })
                .collect();
        }
        let k = (BASE * n / values.len() as f64).max(1.0);
        let shown: Vec<f64> = values.iter().copied().filter(|&d| labelled(d, k)).collect();
        let mut text = if shown.is_empty() {
            Vec::new()
        } else {
            let step = shown.iter().copied().fold(f64::INFINITY, f64::min);
            format_ticks(&shown, step)
        }
        .into_iter();
        values
            .into_iter()
            .map(|value| Tick {
                value,
                label: if labelled(value, k) {
                    text.next().unwrap_or_default()
                } else {
                    String::new()
                },
            })
            .collect()
    }

    fn nice(&self, _count: usize) -> Self {
        let (mut lo, mut hi) = self.bounds();
        if lo == hi {
            (lo, hi) = (lo - lo.abs() / 10.0, hi + hi.abs() / 10.0);
        }
        let lo = pow10f(lo.log10().floor());
        let hi = pow10f(hi.log10().ceil());
        Self {
            domain: if self.domain[1] < self.domain[0] {
                [hi, lo]
            } else {
                [lo, hi]
            },
            range: self.range,
        }
    }
}
