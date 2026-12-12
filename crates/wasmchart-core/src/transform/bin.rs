//! Histogram binning (WART-33).
//!
//! Bins `values` the way `numpy.histogram` does: half-open bins `[a, b)` with the last bin closed,
//! non-finite values dropped with a warning. Count and rule methods follow numpy's
//! `_get_outer_edges`, `_get_bin_edges` and uniform-bin fast path; width and threshold bins use
//! `searchsorted`. The numpy fixtures in `tests/fixtures/histogram/` are the authority.

use std::borrow::Cow;

use crate::charts::ChartWarning;
use crate::spec::{BinMethod, BinsSpec};
use crate::warnings::{BINS_CLAMPED, NON_FINITE_DROPPED, OUT_OF_RANGE_DROPPED};

/// The most bins computed methods produce (P18).
const MAX_BINS: f64 = 1000.0;

/// The result of binning.
#[derive(Debug, Clone, PartialEq)]
pub struct Binned {
    /// Bin edges, ascending; `counts.len() + 1` of them.
    pub edges: Vec<f64>,
    /// The number of values in each bin.
    pub counts: Vec<u64>,
    /// The sum of `counts` (finite, in-range values).
    pub total: u64,
    /// Non-finite values dropped, values outside thresholds dropped, bins clamped (in that order).
    pub warnings: Vec<ChartWarning>,
}

/// Bins `values` with `spec`; `None` is the default method (Freedman-Diaconis, Sturges when the
/// IQR is 0).
///
/// Never errors or panics; `spec` must have passed validation (`spec::validate_bins` and
/// WART-12's rules).
pub fn bin(values: &[f64], spec: Option<&BinsSpec>) -> Binned {
    let mut warnings = Vec::new();
    let finite: Cow<[f64]> = if values.iter().all(|v| v.is_finite()) {
        Cow::Borrowed(values)
    } else {
        Cow::Owned(values.iter().copied().filter(|v| v.is_finite()).collect())
    };
    let dropped = values.len() - finite.len();
    if dropped > 0 {
        warnings.push(ChartWarning {
            code: NON_FINITE_DROPPED,
            path: "data.values".to_string(),
            message: format!("{dropped} non-finite values dropped"),
        });
    }

    let (edges, counts) = match spec {
        Some(BinsSpec::Thresholds { thresholds }) => {
            let (counts, outside) = count_sorted(&finite, thresholds, false);
            if outside > 0 {
                warnings.push(ChartWarning {
                    code: OUT_OF_RANGE_DROPPED,
                    path: "bins.thresholds".to_string(),
                    message: format!("{outside} values outside the thresholds dropped"),
                });
            }
            (thresholds.clone(), counts)
        }
        Some(BinsSpec::Width { width }) => {
            let (anchor, n) = match min_max(&finite) {
                Some((lo, hi)) => {
                    let anchor = (lo / width).floor() * width;
                    (anchor, ((hi - anchor) / width).ceil().max(1.0))
                }
                None => (0.0, 1.0),
            };
            let edges = if n > MAX_BINS {
                warnings.push(clamped(n));
                linspace(anchor, anchor + n * width, MAX_BINS as usize)
            } else {
                (0..=n as usize)
                    .map(|k| anchor + k as f64 * width)
                    .collect()
            };
            let (counts, _) = count_sorted(&finite, &edges, true);
            (edges, counts)
        }
        Some(BinsSpec::Count { count }) => equal_bins(&finite, f64::from(*count), &mut warnings),
        Some(BinsSpec::Method { method }) => {
            let (first, last) = outer_edges(&finite);
            let n = rule_bins(&finite, *method, first, last);
            equal_bins(&finite, n, &mut warnings)
        }
        None => {
            let (first, last) = outer_edges(&finite);
            let n = rule_bins(&finite, BinMethod::FreedmanDiaconis, first, last);
            equal_bins(&finite, n, &mut warnings)
        }
    };
    let total = counts.iter().sum();
    Binned {
        edges,
        counts,
        total,
        warnings,
    }
}

fn clamped(n: f64) -> ChartWarning {
    ChartWarning {
        code: BINS_CLAMPED,
        path: "bins".to_string(),
        message: format!("{n:.0} bins requested, clamped to {MAX_BINS:.0}"),
    }
}

fn min_max(v: &[f64]) -> Option<(f64, f64)> {
    let first = *v.first()?;
    Some(
        v.iter()
            .fold((first, first), |(lo, hi), &x| (lo.min(x), hi.max(x))),
    )
}

/// numpy's `_get_outer_edges` with no `range`.
fn outer_edges(v: &[f64]) -> (f64, f64) {
    let (lo, hi) = min_max(v).unwrap_or((0.0, 1.0));
    if lo == hi {
        (lo - 0.5, hi + 0.5)
    } else {
        (lo, hi)
    }
}

/// `numpy.linspace(first, last, n + 1)`.
fn linspace(first: f64, last: f64, n: usize) -> Vec<f64> {
    let step = (last - first) / n as f64;
    let mut edges: Vec<f64> = (0..n).map(|k| k as f64 * step + first).collect();
    edges.push(last);
    edges
}

/// `n` equal bins over the outer edges (clamped to 1000 with a warning) and their counts.
fn equal_bins(finite: &[f64], n: f64, warnings: &mut Vec<ChartWarning>) -> (Vec<f64>, Vec<u64>) {
    let (first, last) = outer_edges(finite);
    let n = if n > MAX_BINS {
        warnings.push(clamped(n));
        MAX_BINS
    } else {
        n
    };
    let n = n as usize;
    let edges = linspace(first, last, n);
    let mut counts = vec![0u64; n];
    for &x in finite {
        counts[uniform_index(x, &edges)] += 1;
    }
    (edges, counts)
}

/// numpy's uniform-bin fast path: estimate the index, then correct it against the edges.
fn uniform_index(x: f64, edges: &[f64]) -> usize {
    let n = edges.len() - 1;
    let (first, last) = (edges[0], edges[n]);
    let mut k = (((x - first) / (last - first)) * n as f64) as usize;
    if k >= n {
        k = n - 1;
    }
    if x < edges[k] {
        k = k.saturating_sub(1);
    } else if x >= edges[k + 1] && k != n - 1 {
        k += 1;
    }
    k
}

/// Counts finite `values` into the bins of sorted `edges` (numpy `searchsorted(side='right') - 1`,
/// the last edge belonging to the last bin). Returns the counts and how many values lie outside;
/// with `clamp`, outside values go to the nearest end bin instead of being dropped.
fn count_sorted(values: &[f64], edges: &[f64], clamp: bool) -> (Vec<u64>, u64) {
    let nbins = edges.len().saturating_sub(1);
    let mut counts = vec![0u64; nbins];
    let mut outside = 0;
    if nbins == 0 {
        return (counts, values.len() as u64);
    }
    let (first, last) = (edges[0], edges[nbins]);
    for &x in values {
        let k = if x < first {
            if clamp {
                0
            } else {
                outside += 1;
                continue;
            }
        } else if x > last {
            if clamp {
                nbins - 1
            } else {
                outside += 1;
                continue;
            }
        } else if x == last {
            nbins - 1
        } else {
            edges.partition_point(|e| *e <= x) - 1
        };
        counts[k] += 1;
    }
    (counts, outside)
}

/// The number of bins a rule gives, as an f64 (numpy `_get_bin_edges` for string `bins`).
fn rule_bins(finite: &[f64], method: BinMethod, first: f64, last: f64) -> f64 {
    if finite.is_empty() {
        return 1.0;
    }
    let width = match method {
        BinMethod::Sturges => sturges_width(finite),
        BinMethod::Scott => scott_width(finite),
        BinMethod::FreedmanDiaconis => {
            let w = freedman_diaconis_width(finite);
            if w == 0.0 { sturges_width(finite) } else { w }
        }
    };
    if width.is_finite() && width > 0.0 {
        ((last - first) / width).ceil()
    } else {
        1.0
    }
}

fn ptp(v: &[f64]) -> f64 {
    min_max(v).map_or(0.0, |(lo, hi)| hi - lo)
}

fn sturges_width(v: &[f64]) -> f64 {
    ptp(v) / ((v.len() as f64).log2() + 1.0)
}

fn scott_width(v: &[f64]) -> f64 {
    let n = v.len() as f64;
    let mean = pairwise_sum(v) / n;
    let squares: Vec<f64> = v.iter().map(|x| (x - mean) * (x - mean)).collect();
    let std = (pairwise_sum(&squares) / n).sqrt();
    (24.0 * std::f64::consts::PI.powf(0.5) / n).powf(1.0 / 3.0) * std
}

fn freedman_diaconis_width(v: &[f64]) -> f64 {
    let iqr = iqr(v);
    2.0 * iqr * (v.len() as f64).powf(-1.0 / 3.0)
}

/// The interquartile range (numpy's default linear percentiles, 75th minus 25th) of non-empty `v`.
///
/// Selects the four order statistics it needs with `select_nth_unstable_by` (linear time on one
/// copy) instead of sorting the whole copy.
fn iqr(v: &[f64]) -> f64 {
    let n = v.len();
    let mut buf = v.to_vec();
    let position = |q: f64| {
        let virtual_index = (n - 1) as f64 * q;
        let previous = virtual_index.floor();
        (previous as usize, virtual_index - previous)
    };
    let (i25, g25) = position(0.25);
    let (i75, g75) = position(0.75);
    // `i25 <= i75`. Select the 25th's index over everything, then the 75th's inside the part
    // above it; the value after an index is the minimum of the part above it.
    let (a25, b25, a75, b75);
    buf.select_nth_unstable_by(i25, f64::total_cmp);
    a25 = buf[i25];
    let upper = &mut buf[i25 + 1..];
    b25 = upper.iter().copied().min_by(f64::total_cmp).unwrap_or(a25);
    if i75 == i25 {
        (a75, b75) = (a25, b25);
    } else {
        let k = i75 - (i25 + 1);
        upper.select_nth_unstable_by(k, f64::total_cmp);
        a75 = upper[k];
        b75 = upper[k + 1..]
            .iter()
            .copied()
            .min_by(f64::total_cmp)
            .unwrap_or(a75);
    }
    interpolate(a75, b75, g75) - interpolate(a25, b25, g25)
}

/// numpy's linear interpolation between neighbours `a` and `b` (`b` is `a` at the last index).
fn interpolate(a: f64, b: f64, gamma: f64) -> f64 {
    let diff = b - a;
    if gamma >= 0.5 {
        b - diff * (1.0 - gamma)
    } else {
        a + diff * gamma
    }
}

/// numpy's pairwise summation (`np.add.reduce` on a contiguous f64 array), so means and
/// variances agree with numpy to the last bit.
fn pairwise_sum(a: &[f64]) -> f64 {
    let n = a.len();
    if n < 8 {
        a.iter().fold(-0.0, |acc, x| acc + x)
    } else if n <= 128 {
        let mut r = [0.0; 8];
        r.copy_from_slice(&a[..8]);
        let mut i = 8;
        while i < n - n % 8 {
            for (j, rj) in r.iter_mut().enumerate() {
                *rj += a[i + j];
            }
            i += 8;
        }
        let mut res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
        for x in &a[i..] {
            res += x;
        }
        res
    } else {
        let mut n2 = n / 2;
        n2 -= n2 % 8;
        pairwise_sum(&a[..n2]) + pairwise_sum(&a[n2..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn count(n: u32) -> BinsSpec {
        BinsSpec::Count { count: n }
    }

    #[test]
    fn iqr_by_selection_matches_a_full_sort() {
        // Sort-based reference: numpy's linear percentile of the sorted copy.
        fn reference(v: &[f64]) -> f64 {
            let mut s = v.to_vec();
            s.sort_by(f64::total_cmp);
            let at = |q: f64| {
                let vi = (s.len() - 1) as f64 * q;
                let i = vi.floor() as usize;
                interpolate(s[i], s[(i + 1).min(s.len() - 1)], vi - i as f64)
            };
            at(0.75) - at(0.25)
        }
        let mut state = 7u32;
        for n in (1..40).chain([100, 1001]) {
            let v: Vec<f64> = (0..n)
                .map(|_| {
                    state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    f64::from(state >> 20) % 17.0 // ties on purpose
                })
                .collect();
            assert_eq!(iqr(&v), reference(&v), "n = {n}");
        }
    }

    #[test]
    fn interior_edge_goes_to_upper_bin() {
        let b = bin(&[0.0, 5.0, 10.0], Some(&count(2)));
        assert_eq!(b.edges, vec![0.0, 5.0, 10.0]);
        assert_eq!(b.counts, vec![1, 2]);
        let t = BinsSpec::Thresholds {
            thresholds: vec![0.0, 5.0, 10.0],
        };
        assert_eq!(bin(&[5.0], Some(&t)).counts, vec![0, 1]);
    }

    #[test]
    fn last_edge_goes_to_last_bin() {
        let t = BinsSpec::Thresholds {
            thresholds: vec![0.0, 5.0, 10.0],
        };
        let b = bin(&[10.0], Some(&t));
        assert_eq!(b.counts, vec![0, 1]);
        assert!(b.warnings.is_empty());
    }

    #[test]
    fn freedman_diaconis_with_zero_iqr_uses_sturges() {
        // IQR 0: most values equal, a few outliers.
        let mut v = vec![5.0; 20];
        v.extend([0.0, 10.0]);
        let fd = bin(
            &v,
            Some(&BinsSpec::Method {
                method: BinMethod::FreedmanDiaconis,
            }),
        );
        let st = bin(
            &v,
            Some(&BinsSpec::Method {
                method: BinMethod::Sturges,
            }),
        );
        assert_eq!(fd.counts.len(), st.counts.len());
        assert!(fd.counts.len() > 1);
        assert_eq!(bin(&v, None).counts, st.counts);
    }

    #[test]
    fn width_bins_anchor_on_a_multiple() {
        let b = bin(&[7.0, 12.0, 23.0], Some(&BinsSpec::Width { width: 5.0 }));
        assert_eq!(b.edges, vec![5.0, 10.0, 15.0, 20.0, 25.0]);
        assert_eq!(b.counts, vec![1, 1, 0, 1]);
    }

    #[test]
    fn values_outside_thresholds_are_dropped_and_counted() {
        let t = BinsSpec::Thresholds {
            thresholds: vec![0.0, 10.0],
        };
        let b = bin(&[-1.0, 5.0, 11.0], Some(&t));
        assert_eq!(b.counts, vec![1]);
        assert_eq!(b.total, 1);
        assert_eq!(
            b.warnings,
            vec![ChartWarning {
                code: "W021",
                path: "bins.thresholds".into(),
                message: "2 values outside the thresholds dropped".into(),
            }]
        );
    }

    #[test]
    fn non_finite_values_are_dropped_with_a_warning() {
        let b = bin(
            &[1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY],
            Some(&count(1)),
        );
        assert_eq!(b.counts, vec![1]);
        assert_eq!(b.warnings.len(), 1);
        assert_eq!(b.warnings[0].code, "W020");
        assert_eq!(b.warnings[0].message, "3 non-finite values dropped");
    }

    #[test]
    fn count_is_clamped_to_1000() {
        let v: Vec<f64> = (0..100).map(f64::from).collect();
        let b = bin(&v, Some(&count(5000)));
        assert_eq!(b.counts.len(), 1000);
        assert_eq!(b.edges.len(), 1001);
        assert_eq!(b.total, 100);
        assert_eq!(b.warnings.len(), 1);
        assert_eq!(b.warnings[0].code, "W022");
        assert_eq!(b.warnings[0].path, "bins");
        assert_eq!(
            b.warnings[0].message,
            "5000 bins requested, clamped to 1000"
        );
    }

    #[test]
    fn tiny_width_is_clamped_without_overflow() {
        let v: Vec<f64> = (0..=10).map(|k| f64::from(k) * 1e5).collect();
        let b = bin(&v, Some(&BinsSpec::Width { width: 1e-9 }));
        assert_eq!(b.counts.len(), 1000);
        assert_eq!(b.total, 11);
        assert_eq!(b.warnings.len(), 1);
        assert_eq!(b.warnings[0].code, "W022");
    }

    #[test]
    fn empty_and_degenerate_inputs() {
        let b = bin(&[], None);
        assert_eq!(
            (b.edges.clone(), b.counts.clone()),
            (vec![0.0, 1.0], vec![0])
        );
        let b = bin(&[3.0, 3.0], Some(&count(2)));
        assert_eq!(b.edges, vec![2.5, 3.0, 3.5]);
        assert_eq!(b.counts, vec![0, 2]);
        let b = bin(&[], Some(&BinsSpec::Width { width: 2.0 }));
        assert_eq!((b.edges, b.counts), (vec![0.0, 2.0], vec![0]));
    }
}
