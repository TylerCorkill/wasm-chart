//! The histogram chart (WART-34): WART-33's bins as one rect per non-empty bin, with y as count,
//! density or percent.

use super::hit::{BinItem, HistogramHit, HitCtx, HitResult};
use super::{AxesOptions, AxisOptions, ChartError, ChartKind, Domains, MarkCtx, Transformed};
use crate::data::{Column, DataSet};
use crate::scene::{Fill, HitRef, Mark, Pt, Rect};
use crate::spec::{CommonSpec, HistogramSpec, Normalize, ScaleKind};
use crate::transform::{Binned, bin};

/// Bars narrower than this many px get no gap between neighbours (P19).
const MIN_GAPPED_WIDTH: f64 = 2.0;
/// Inset on each side of a bar that has a gap, in px (so neighbours are 1 px apart).
const HALF_GAP: f64 = 0.5;

/// The histogram chart.
pub struct Histogram;

/// What `transform` computes.
#[derive(Debug, Clone, PartialEq)]
pub struct HistogramDerived {
    /// The bins from WART-33.
    pub binned: Binned,
    /// The y value of each bin after normalisation.
    pub values: Vec<f64>,
    /// How `values` was normalised.
    pub normalize: Normalize,
}

fn normalize_of(spec: &HistogramSpec) -> Normalize {
    spec.y
        .as_ref()
        .and_then(|y| y.normalize)
        .unwrap_or(Normalize::Count)
}

impl ChartKind for Histogram {
    type Spec = HistogramSpec;
    type Derived = HistogramDerived;

    fn common(spec: &HistogramSpec) -> &CommonSpec {
        &spec.common
    }

    fn axes(spec: &HistogramSpec, d: &HistogramDerived) -> AxesOptions {
        let (x, y) = (spec.x.as_ref(), spec.y.as_ref());
        AxesOptions {
            x: AxisOptions {
                scale: ScaleKind::Linear,
                utc: false,
                title: x.and_then(|a| a.label.clone()),
                grid: x.and_then(|a| a.grid),
                tick_suffix: None,
            },
            y: AxisOptions {
                scale: ScaleKind::Linear,
                utc: false,
                title: y.and_then(|a| a.label.clone()),
                grid: y.and_then(|a| a.grid),
                tick_suffix: (d.normalize == Normalize::Percent).then(|| "%".to_string()),
            },
        }
    }

    fn transform(
        spec: &HistogramSpec,
        data: &[DataSet],
    ) -> Result<Transformed<HistogramDerived>, ChartError> {
        let values = match data
            .get(spec.data.index as usize)
            .and_then(|d| d.get("values"))
        {
            Some(Column::F64(v) | Column::Time(v)) => v,
            _ => {
                return Err(ChartError::Internal(format!(
                    "histogram: no numeric column \"values\" in data slot {}",
                    spec.data.index
                )));
            }
        };
        let normalize = normalize_of(spec);
        let mut binned = bin(values, spec.bins.as_ref());
        let warnings = std::mem::take(&mut binned.warnings);
        let total = binned.total as f64;
        let per_bin = binned.counts.iter().zip(binned.edges.windows(2));
        let values = per_bin
            .map(|(&c, e)| {
                let c = c as f64;
                if total == 0.0 {
                    0.0
                } else {
                    match normalize {
                        Normalize::Count => c,
                        Normalize::Density => c / (total * (e[1] - e[0])),
                        Normalize::Percent => 100.0 * c / total,
                    }
                }
            })
            .collect();
        Ok(Transformed {
            derived: HistogramDerived {
                binned,
                values,
                normalize,
            },
            warnings,
        })
    }

    fn domains(_: &HistogramSpec, d: &HistogramDerived) -> Domains {
        let e = &d.binned.edges;
        let max = d.values.iter().copied().fold(0.0, f64::max);
        Domains {
            x: Some((e[0], e[e.len() - 1])),
            y: Some(if max > 0.0 { (0.0, max) } else { (0.0, 1.0) }),
            nice_x: false,
            nice_y: true,
        }
    }

    fn marks(_: &HistogramSpec, d: &HistogramDerived, cx: &MarkCtx) -> Vec<Mark> {
        let fill = Fill {
            color: cx.theme.palette[0],
        };
        let y0 = cx.y.map(0.0);
        let mut marks = Vec::new();
        for (k, (&v, e)) in d.values.iter().zip(d.binned.edges.windows(2)).enumerate() {
            if v <= 0.0 {
                continue;
            }
            let (l, r) = (cx.x.map(e[0]), cx.x.map(e[1]));
            let inset = if r - l >= MIN_GAPPED_WIDTH {
                HALF_GAP
            } else {
                0.0
            };
            let top = cx.y.map(v);
            marks.push(Mark::Rect {
                rect: Rect {
                    x: (l + inset) as f32,
                    y: top as f32,
                    w: (r - l - 2.0 * inset) as f32,
                    h: (y0 - top) as f32,
                },
                fill,
                hit: Some(HitRef {
                    series: 0,
                    index: k as u32,
                }),
            });
        }
        marks
    }

    /// The bin whose `[x0, x1)` holds the pointer's x (the last bin is closed).
    fn hit(_: &HistogramSpec, d: &HistogramDerived, cx: &HitCtx, p: Pt) -> Option<HitResult> {
        let e = &d.binned.edges;
        let bins = e.len().checked_sub(1).filter(|&n| n > 0)?;
        let v = cx.x.invert(f64::from(p.x));
        let k = (e.partition_point(|&edge| edge <= v).max(1) - 1).min(bins - 1);
        let value = d.values[k];
        Some(HitResult::Histogram(HistogramHit {
            x_is_time: false,
            items: vec![BinItem {
                index: k as u32,
                x0: e[k],
                x1: e[k + 1],
                count: d.binned.counts[k] as f64,
                value,
                px: (cx.x.map(e[k]) + cx.x.map(e[k + 1])) / 2.0,
                py: cx.y.map(value),
                last: k == bins - 1,
            }],
        }))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::spec::parse_value;

    fn data(values: &[f64]) -> Vec<DataSet> {
        vec![
            DataSet::from_columns(
                "d",
                vec![("values".to_string(), Column::F64(values.to_vec()))],
            )
            .unwrap(),
        ]
    }

    fn run(values: &[f64], extra: serde_json::Value) -> Transformed<HistogramDerived> {
        let data = data(values);
        let mut s = json!({ "type": "histogram", "data": { "$data": 0 } });
        s.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let spec: HistogramSpec = parse_value(s, &data).unwrap();
        Histogram::transform(&spec, &data).unwrap()
    }

    fn sample() -> Vec<f64> {
        (0..500).map(|i| ((i * 37) % 101) as f64 / 10.0).collect()
    }

    #[test]
    fn density_integrates_to_one() {
        let t = run(
            &sample(),
            json!({ "bins": { "count": 7 }, "y": { "normalize": "density" } }),
        );
        let d = t.derived;
        let sum: f64 = d
            .values
            .iter()
            .zip(d.binned.edges.windows(2))
            .map(|(v, e)| v * (e[1] - e[0]))
            .sum();
        assert!((sum - 1.0).abs() < 1e-12, "{sum}");
    }

    #[test]
    fn percent_sums_to_100() {
        let t = run(&sample(), json!({ "y": { "normalize": "percent" } }));
        let sum: f64 = t.derived.values.iter().sum();
        assert!((sum - 100.0).abs() < 1e-9, "{sum}");
    }

    #[test]
    fn count_is_the_counts() {
        let t = run(&[1.0, 2.0, 2.0, 3.0], json!({ "bins": { "count": 2 } }));
        assert_eq!(t.derived.values, [1.0, 3.0]);
    }

    #[test]
    fn all_zero_values_give_unit_y_domain() {
        for v in [vec![], vec![f64::NAN, f64::INFINITY]] {
            let t = run(&v, json!({}));
            let spec: HistogramSpec = parse_value(
                json!({ "type": "histogram", "data": { "$data": 0 } }),
                &data(&v),
            )
            .unwrap();
            let d = Histogram::domains(&spec, &t.derived);
            assert_eq!(d.y, Some((0.0, 1.0)));
            assert_eq!(d.x, Some((0.0, 1.0)));
            assert!(!d.nice_x && d.nice_y);
        }
    }

    #[test]
    fn nan_gives_exactly_one_w020() {
        let t = run(&[1.0, f64::NAN, 2.0, 3.0], json!({}));
        let codes: Vec<_> = t.warnings.iter().map(|w| w.code).collect();
        assert_eq!(codes, ["W020"]);
    }

    #[test]
    fn percent_axis_has_suffix() {
        let t = run(&[1.0, 2.0], json!({ "y": { "normalize": "percent" } }));
        let spec: HistogramSpec = parse_value(
            json!({ "type": "histogram", "data": { "$data": 0 }, "y": { "normalize": "percent" } }),
            &data(&[1.0, 2.0]),
        )
        .unwrap();
        let a = Histogram::axes(&spec, &t.derived);
        assert_eq!(a.y.tick_suffix.as_deref(), Some("%"));
        assert_eq!(a.x.tick_suffix, None);
    }
}
