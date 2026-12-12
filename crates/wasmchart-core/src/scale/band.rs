//! Band scale: equal-width bands with padding, for categorical axes.

use std::collections::HashMap;

use super::Tick;

/// A scale from an ordered list of string keys to equal-width pixel bands.
///
/// Semantics follow d3-scale's `scaleBand`: `step = range / max(1, n -
/// paddingInner + 2 * paddingOuter)`, `bandwidth = step * (1 - paddingInner)`,
/// the leftover space is split by `align`, and with `round` the step,
/// bandwidth and start are rounded to whole pixels. A reversed range
/// (`range[1] < range[0]`) lays the first key at the high end; [`map`](Self::map)
/// still returns each band's lower pixel edge.
///
/// The range is in CSS pixels. Duplicate domain keys keep their first
/// occurrence. No input is validated: a NaN range gives NaN positions, never a
/// panic. NaN passed to a padding or align setter is ignored (the previous
/// value is kept).
///
/// ```
/// use wasmchart_core::scale::BandScale;
///
/// let s = BandScale::new(vec!["a".into(), "b".into()], [0.0, 100.0]);
/// assert_eq!(s.map("b"), Some(50.0));
/// assert_eq!(s.map("z"), None);
/// ```
#[derive(Debug, Clone)]
pub struct BandScale {
    keys: Vec<String>,
    index: HashMap<String, usize>,
    range: [f64; 2],
    padding_inner: f64,
    padding_outer: f64,
    align: f64,
    round: bool,
    starts: Vec<f64>,
    step: f64,
    bandwidth: f64,
}

impl BandScale {
    /// A scale over `domain` (first occurrence of each key kept) and `range`
    /// in CSS pixels, with paddings 0, align 0.5 and no rounding.
    pub fn new(domain: Vec<String>, range: [f64; 2]) -> BandScale {
        let mut keys = Vec::with_capacity(domain.len());
        let mut index = HashMap::with_capacity(domain.len());
        for k in domain {
            if !index.contains_key(&k) {
                index.insert(k.clone(), keys.len());
                keys.push(k);
            }
        }
        let mut s = BandScale {
            keys,
            index,
            range,
            padding_inner: 0.0,
            padding_outer: 0.0,
            align: 0.5,
            round: false,
            starts: Vec::new(),
            step: 0.0,
            bandwidth: 0.0,
        };
        s.rescale();
        s
    }

    /// Inner padding (fraction of the step between bands), clamped to `[0, 1]`.
    /// NaN is ignored and the previous value kept.
    pub fn padding_inner(mut self, p: f64) -> Self {
        if !p.is_nan() {
            self.padding_inner = p.clamp(0.0, 1.0);
            self.rescale();
        }
        self
    }

    /// Outer padding (in steps, before the first and after the last band),
    /// clamped to `>= 0`. NaN is ignored and the previous value kept.
    pub fn padding_outer(mut self, p: f64) -> Self {
        if !p.is_nan() {
            self.padding_outer = p.max(0.0);
            self.rescale();
        }
        self
    }

    /// Sets both paddings: inner clamped to `[0, 1]`, outer to `>= 0`
    /// (so `padding(2)` gives inner 1, outer 2). NaN is ignored.
    pub fn padding(self, p: f64) -> Self {
        self.padding_inner(p).padding_outer(p)
    }

    /// Where leftover space goes: 0 puts it after the bands, 1 before, 0.5
    /// splits it. Clamped to `[0, 1]`; NaN is ignored.
    pub fn align(mut self, a: f64) -> Self {
        if !a.is_nan() {
            self.align = a.clamp(0.0, 1.0);
            self.rescale();
        }
        self
    }

    /// Round step, bandwidth and start to whole pixels.
    pub fn round(mut self, r: bool) -> Self {
        self.round = r;
        self.rescale();
        self
    }

    /// Start of the band for `key` in pixels (its lower edge), or `None` for a
    /// key not in the domain.
    pub fn map(&self, key: &str) -> Option<f64> {
        self.index.get(key).map(|&i| self.starts[i])
    }

    /// Width of each band in pixels.
    pub fn bandwidth(&self) -> f64 {
        self.bandwidth
    }

    /// Distance between the starts of adjacent bands in pixels.
    pub fn step(&self) -> f64 {
        self.step
    }

    /// One tick per unique key in domain order: `value` is the band centre in
    /// pixels (`map + bandwidth / 2`, not rounded), `label` the key.
    pub fn ticks(&self) -> Vec<Tick> {
        self.keys
            .iter()
            .zip(&self.starts)
            .map(|(k, s)| Tick {
                value: s + self.bandwidth / 2.0,
                label: k.clone(),
            })
            .collect()
    }

    fn rescale(&mut self) {
        let n = self.keys.len() as f64;
        let reverse = self.range[1] < self.range[0];
        let (mut start, stop) = if reverse {
            (self.range[1], self.range[0])
        } else {
            (self.range[0], self.range[1])
        };
        let mut step =
            (stop - start) / (n - self.padding_inner + self.padding_outer * 2.0).max(1.0);
        if self.round {
            step = step.floor();
        }
        start += (stop - start - step * (n - self.padding_inner)) * self.align;
        let mut bandwidth = step * (1.0 - self.padding_inner);
        if self.round {
            start = js_round(start);
            bandwidth = js_round(bandwidth);
        }
        let mut starts: Vec<f64> = (0..self.keys.len())
            .map(|i| start + step * i as f64)
            .collect();
        if reverse {
            starts.reverse();
        }
        self.starts = starts;
        self.step = step;
        self.bandwidth = bandwidth;
    }
}

/// JavaScript `Math.round` (ties toward +infinity), as d3 uses.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(n: usize) -> Vec<String> {
        (0..n).map(|i| format!("k{i}")).collect()
    }

    #[derive(serde::Deserialize)]
    struct TickCase {
        value: f64,
        label: String,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        domain: Vec<String>,
        range: [f64; 2],
        padding_inner: f64,
        padding_outer: f64,
        align: f64,
        round: bool,
        bandwidth: f64,
        step: f64,
        positions: Vec<f64>,
        ticks: Vec<TickCase>,
    }

    #[test]
    fn matches_d3_fixtures() {
        let path =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/scale/band.json");
        let text = std::fs::read_to_string(&path).unwrap();
        let cases: Vec<Case> = serde_json::from_str(&text).unwrap();
        assert!(cases.len() >= 12);
        let near = |a: f64, b: f64| (a - b).abs() <= 1e-9;
        for (i, c) in cases.iter().enumerate() {
            let s = BandScale::new(c.domain.clone(), c.range)
                .padding_inner(c.padding_inner)
                .padding_outer(c.padding_outer)
                .align(c.align)
                .round(c.round);
            let tag = format!("case {i} {:?} {:?}", c.domain, c.range);
            assert!(near(s.step(), c.step), "{tag}: step");
            assert!(near(s.bandwidth(), c.bandwidth), "{tag}: bandwidth");
            let ticks = s.ticks();
            assert_eq!(ticks.len(), c.ticks.len(), "{tag}: tick count");
            assert_eq!(ticks.len(), c.positions.len(), "{tag}: position count");
            for ((t, f), p) in ticks.iter().zip(&c.ticks).zip(&c.positions) {
                assert_eq!(t.label, f.label, "{tag}");
                assert!(near(t.value, f.value), "{tag}: tick {}", t.label);
                assert!(near(s.map(&t.label).unwrap(), *p), "{tag}: map {}", t.label);
            }
            assert_eq!(s.map("not-a-key"), None);
        }
    }

    #[test]
    fn inner_padding_is_clamped() {
        let neg = BandScale::new(keys(3), [0.0, 90.0]).padding_inner(-1.0);
        assert_eq!(neg.bandwidth(), neg.step());
        let big = BandScale::new(keys(3), [0.0, 90.0]).padding_inner(5.0);
        assert_eq!(big.bandwidth(), 0.0);
    }

    #[test]
    fn outer_padding_is_clamped() {
        let s = BandScale::new(keys(3), [0.0, 90.0]).padding_outer(-2.0);
        assert_eq!(s.step(), 30.0);
        assert_eq!(s.map("k0"), Some(0.0));
    }

    #[test]
    fn padding_sets_both() {
        let a = BandScale::new(keys(3), [0.0, 100.0]).padding(2.0);
        assert_eq!(a.bandwidth(), 0.0);
        assert_eq!(a.step(), 100.0 / (3.0 - 1.0 + 4.0));
        let b = BandScale::new(keys(3), [0.0, 100.0])
            .padding_inner(1.0)
            .padding_outer(2.0);
        assert_eq!(a.step(), b.step());
        assert_eq!(a.map("k1"), b.map("k1"));
    }

    #[test]
    fn align_is_clamped() {
        let mk = |a| {
            BandScale::new(keys(2), [0.0, 100.0])
                .padding_inner(0.5)
                .align(a)
        };
        assert_eq!(mk(-3.0).map("k0"), mk(0.0).map("k0"));
        assert_eq!(mk(7.0).map("k0"), mk(1.0).map("k0"));
    }

    #[test]
    fn nan_does_not_panic() {
        let s = BandScale::new(keys(3), [f64::NAN, 10.0]);
        assert!(s.step().is_nan());
        assert!(s.map("k1").unwrap().is_nan());
        let _ = s.ticks();
        let kept = BandScale::new(keys(3), [0.0, 90.0])
            .padding_inner(0.5)
            .padding_outer(1.0)
            .align(0.25);
        let nan = kept
            .clone()
            .padding_inner(f64::NAN)
            .padding_outer(f64::NAN)
            .padding(f64::NAN)
            .align(f64::NAN);
        assert_eq!(nan.step(), kept.step());
        assert_eq!(nan.map("k2"), kept.map("k2"));
    }

    #[test]
    fn empty_domain_and_duplicates() {
        let e = BandScale::new(vec![], [0.0, 100.0]);
        assert_eq!(e.step(), 100.0);
        assert_eq!(e.bandwidth(), 100.0);
        assert!(e.ticks().is_empty());
        assert_eq!(e.map("a"), None);
        let d = BandScale::new(vec!["a".into(), "b".into(), "a".into()], [0.0, 100.0]);
        assert_eq!(d.ticks().len(), 2);
        assert_eq!(d.step(), 50.0);
    }

    #[test]
    fn zero_width_range() {
        let s = BandScale::new(keys(3), [10.0, 10.0]);
        assert_eq!(s.bandwidth(), 0.0);
        assert_eq!(s.map("k2"), Some(10.0));
    }
}
