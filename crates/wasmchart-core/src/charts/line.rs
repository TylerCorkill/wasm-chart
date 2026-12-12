//! The line chart's data-space stage (WART-29): per-series x/y arrays, runs split at missing
//! values, x ordering, the resolved x scale and the domains; and (WART-30) `impl ChartKind for
//! Line`, which draws each run as a path, or a dot when it is a single point.

use std::ops::Range;

use super::hit::{HitCtx, HitResult, LineHit, LineItem, css_color};
use super::{
    AxesOptions, AxisOptions, ChartError, ChartKind, ChartWarning, Domains, Legend, MarkCtx,
    Transformed, line_style,
};
use crate::data::{Column, DataSet};
use crate::scale::ContinuousScale;
use crate::scene::{Cap, Curve, HitRef, Join, Mark, PointStyle, Pt, Stroke};
use crate::spec::{CommonSpec, CurveKind, LineSpec, ScaleKind};
use crate::theme::Theme;
use crate::warnings::LOG_NON_POSITIVE;

/// Radius in CSS px of a marker and of the dot drawn for a run of one point (P14).
const DOT_RADIUS: f32 = 3.0;

impl From<CurveKind> for Curve {
    fn from(k: CurveKind) -> Curve {
        match k {
            CurveKind::Linear => Curve::Linear,
            CurveKind::Step => Curve::Step,
            CurveKind::Monotone => Curve::Monotone,
        }
    }
}

/// The line chart.
pub struct Line;

impl ChartKind for Line {
    type Spec = LineSpec;
    type Derived = LineDerived;
    const TRANSFORM_READS_SCALES: bool = true;

    fn common(spec: &LineSpec) -> &CommonSpec {
        &spec.common
    }

    fn axes(spec: &LineSpec, d: &LineDerived) -> AxesOptions {
        AxesOptions {
            x: AxisOptions {
                scale: d.x_scale,
                utc: spec.x.utc.unwrap_or(false),
                title: spec.x.label.clone(),
                grid: spec.x.grid,
                tick_suffix: None,
            },
            y: AxisOptions {
                scale: y_scale(spec),
                utc: false,
                title: spec.y.label.clone(),
                grid: spec.y.grid,
                tick_suffix: None,
            },
        }
    }

    fn transform(
        spec: &LineSpec,
        data: &[DataSet],
    ) -> Result<Transformed<LineDerived>, ChartError> {
        transform(spec, data)
    }

    fn domains(spec: &LineSpec, d: &LineDerived) -> Domains {
        domains(spec, d)
    }

    fn legend(spec: &LineSpec, _: &LineDerived, theme: &Theme) -> Option<Legend> {
        line_style::legend(spec, theme)
    }

    /// Pass 1: every series' paths. Pass 2, per series: a marker per non-missing point when
    /// markers are on, else only the dots of isolated points.
    fn marks(spec: &LineSpec, d: &LineDerived, cx: &MarkCtx) -> Vec<Mark> {
        let curve = Curve::from(spec.curve.unwrap_or(CurveKind::Linear));
        let at = |series: &SeriesLine, i: usize| Pt {
            x: cx.x.map(series.x[i]) as f32,
            y: cx.y.map(series.y[i]) as f32,
        };
        let colors: Vec<_> = spec
            .series
            .iter()
            .enumerate()
            .map(|(i, s)| line_style::series_color(s, i, cx.theme))
            .collect();
        let mut marks = Vec::new();
        for (s, series) in d.series.iter().enumerate() {
            let stroke = Stroke {
                color: colors[s],
                width: cx.theme.series_width,
                dash: None,
                join: Join::Round,
                cap: Cap::Round,
                snap: false,
            };
            for run in series.runs.iter().filter(|r| r.len() >= 2) {
                marks.push(Mark::Path {
                    pts: run.clone().map(|i| at(series, i)).collect(),
                    curve,
                    stroke: stroke.clone(),
                    hit: Some(HitRef {
                        series: s as u32,
                        index: run.start as u32,
                    }),
                });
            }
        }
        for (s, series) in d.series.iter().enumerate() {
            let all = line_style::markers_on(spec, &spec.series[s]);
            for run in &series.runs {
                if !all && run.len() != 1 {
                    continue;
                }
                for i in run.clone() {
                    marks.push(Mark::Point {
                        at: at(series, i),
                        radius: DOT_RADIUS,
                        style: PointStyle {
                            fill: colors[s],
                            stroke: None,
                        },
                        hit: Some(HitRef {
                            series: s as u32,
                            index: i as u32,
                        }),
                    });
                }
            }
        }
        marks
    }

    /// Nearest x across series (ties: the lower x), then one item per series at exactly that x.
    fn hit(spec: &LineSpec, d: &LineDerived, cx: &HitCtx, p: Pt) -> Option<HitResult> {
        let (px, py) = (f64::from(p.x), f64::from(p.y));
        let mut best: Option<(f64, f64)> = None;
        for s in &d.series {
            if let Some(xv) = nearest_x(s, cx.x, px) {
                let dist = (cx.x.map(xv) - px).abs();
                if best.is_none_or(|(bd, bx)| dist < bd || (dist == bd && xv < bx)) {
                    best = Some((dist, xv));
                }
            }
        }
        let (_, xv) = best?;
        let mut items = Vec::new();
        for (k, s) in d.series.iter().enumerate() {
            let Some(i) = first_at(s, xv) else { continue };
            items.push(LineItem {
                series_index: k as u32,
                index: s.source_index.as_ref().map_or(i as u32, |m| m[i]),
                x: s.x[i],
                y: s.y[i],
                px: cx.x.map(s.x[i]),
                py: cx.y.map(s.y[i]),
                color: css_color(line_style::series_color(&spec.series[k], k, cx.theme)),
            });
        }
        let mut primary = 0;
        for (k, it) in items.iter().enumerate() {
            if (it.py - py).abs() < (items[primary].py - py).abs() {
                primary = k;
            }
        }
        Some(HitResult::Line(LineHit {
            primary: primary as u32,
            x_is_time: d.x_scale == ScaleKind::Time,
            items,
        }))
    }
}

/// The x of the drawn point of `s` nearest to pixel `px` (ties: the lower x).
pub(super) fn nearest_x(s: &SeriesLine, scale: &dyn ContinuousScale, px: f64) -> Option<f64> {
    let t = scale.invert(px);
    let r = s.runs.partition_point(|run| s.x[run.end - 1] < t);
    let next = s.runs.get(r).map(|run| {
        let at = s.x[run.clone()].partition_point(|&x| x < t);
        run.start + at
    });
    let prev = match next {
        Some(j) if j > s.runs[r].start => Some(j - 1),
        _ => r.checked_sub(1).map(|q| s.runs[q].end - 1),
    };
    let dist = |i: usize| (scale.map(s.x[i]) - px).abs();
    match (prev, next) {
        (Some(a), Some(b)) => Some(s.x[if dist(b) < dist(a) { b } else { a }]),
        (Some(i), None) | (None, Some(i)) => Some(s.x[i]),
        (None, None) => None,
    }
}

/// The first drawn point of `s` whose x is exactly `xv`: in sorted order, so among equal x the
/// lowest source index.
fn first_at(s: &SeriesLine, xv: f64) -> Option<usize> {
    let r = s.runs.partition_point(|run| s.x[run.end - 1] < xv);
    let run = s.runs.get(r)?;
    let j = run.start + s.x[run.clone()].partition_point(|&x| x < xv);
    (s.x[j] == xv).then_some(j)
}

/// What `transform` computes; `series[i]` lines up with `spec.series[i]`.
#[derive(Debug, Clone, PartialEq)]
pub struct LineDerived {
    /// One entry per series, in input order.
    pub series: Vec<SeriesLine>,
    /// The resolved x scale kind.
    pub x_scale: ScaleKind,
}

/// One series in drawing order.
#[derive(Debug, Clone, PartialEq)]
pub struct SeriesLine {
    /// X values in drawing order. In input order they keep missing slots; sorted, only the
    /// points with finite x remain.
    pub x: Vec<f64>,
    /// Y values, parallel to `x`.
    pub y: Vec<f64>,
    /// Maximal ranges of consecutive non-missing points, as indices into `x`/`y`.
    pub runs: Vec<Range<usize>>,
    /// Original row of each point in `x`/`y`; `None` iff the input order was kept.
    pub source_index: Option<Vec<u32>>,
}

/// The x scale: `x.scale` if set; else `Time` when every series' x column is a time column,
/// otherwise `Linear` (also for no series).
pub fn resolve_x_scale(spec: &LineSpec, data: &[DataSet]) -> ScaleKind {
    if let Some(s) = spec.x.scale {
        return s;
    }
    let field = spec.x.field.as_deref().unwrap_or_default();
    let all_time = !spec.series.is_empty()
        && spec.series.iter().all(|s| {
            matches!(
                data.get(s.data.index as usize).and_then(|d| d.get(field)),
                Some(Column::Time(_))
            )
        });
    if all_time {
        ScaleKind::Time
    } else {
        ScaleKind::Linear
    }
}

fn y_scale(spec: &LineSpec) -> ScaleKind {
    spec.y.scale.unwrap_or(ScaleKind::Linear)
}

fn column<'a>(data: &'a [DataSet], slot: u32, name: &str) -> Result<&'a [f64], ChartError> {
    match data.get(slot as usize).and_then(|d| d.get(name)) {
        Some(Column::F64(v) | Column::Time(v)) => Ok(v),
        _ => Err(ChartError::Internal(format!(
            "line: no numeric column \"{name}\" in data slot {slot}"
        ))),
    }
}

/// Pulls each series' points out of `data`, orders them and splits them into runs.
pub fn transform(
    spec: &LineSpec,
    data: &[DataSet],
) -> Result<Transformed<LineDerived>, ChartError> {
    let x_scale = resolve_x_scale(spec, data);
    let log_x = x_scale == ScaleKind::Log;
    let log_y = y_scale(spec) == ScaleKind::Log;
    let (xf, yf) = (
        spec.x.field.as_deref().unwrap_or_default(),
        spec.y.field.as_deref().unwrap_or_default(),
    );

    let mut series = Vec::with_capacity(spec.series.len());
    let (mut k, mut bad_x, mut bad_y) = (0usize, false, false);
    for s in &spec.series {
        let xs = column(data, s.data.index, xf)?;
        let ys = column(data, s.data.index, yf)?;
        if xs.len() != ys.len() {
            return Err(ChartError::Internal("line: column lengths differ".into()));
        }
        let (x, y, source_index) = if is_sorted(xs) {
            (xs.to_vec(), ys.to_vec(), None)
        } else {
            let mut idx: Vec<u32> = (0..xs.len() as u32)
                .filter(|&i| xs[i as usize].is_finite())
                .collect();
            idx.sort_by(|&a, &b| xs[a as usize].total_cmp(&xs[b as usize]));
            let x = idx.iter().map(|&i| xs[i as usize]).collect();
            let y = idx.iter().map(|&i| ys[i as usize]).collect();
            (x, y, Some(idx))
        };

        let mut runs = Vec::new();
        let mut start = None;
        for i in 0..x.len() {
            let (px, py) = (x[i], y[i]);
            let (bx, by) = (log_x && px <= 0.0, log_y && py <= 0.0);
            if px.is_finite() && py.is_finite() && (bx || by) {
                k += 1;
                bad_x |= bx;
                bad_y |= by;
            }
            let missing = !px.is_finite() || !py.is_finite() || bx || by;
            match (missing, start) {
                (false, None) => start = Some(i),
                (true, Some(st)) => {
                    runs.push(st..i);
                    start = None;
                }
                _ => {}
            }
        }
        if let Some(st) = start {
            runs.push(st..x.len());
        }
        series.push(SeriesLine {
            x,
            y,
            runs,
            source_index,
        });
    }

    let mut warnings = Vec::new();
    if k > 0 {
        let path = match (bad_x, bad_y) {
            (true, true) => "x, y",
            (true, false) => "x",
            _ => "y",
        };
        warnings.push(ChartWarning {
            code: LOG_NON_POSITIVE,
            path: path.to_string(),
            message: format!("{k} values ≤ 0 on a log axis drawn as gaps"),
        });
    }
    Ok(Transformed {
        derived: LineDerived { series, x_scale },
        warnings,
    })
}

/// Finite x values are non-decreasing in input order under `total_cmp`.
fn is_sorted(xs: &[f64]) -> bool {
    let mut prev: Option<f64> = None;
    for &v in xs.iter().filter(|v| v.is_finite()) {
        if let Some(p) = prev
            && p.total_cmp(&v).is_gt()
        {
            return false;
        }
        prev = Some(v);
    }
    true
}

/// Extends `d` to include `v`.
fn include(d: &mut Option<(f64, f64)>, v: f64) {
    *d = Some(match *d {
        Some((lo, hi)) => (lo.min(v), hi.max(v)),
        None => (v, v),
    });
}

/// X and y extents over the points inside runs, across all series. `y.zero` extends y to 0 on a
/// linear y axis. `None` for an axis without such points.
pub fn domains(spec: &LineSpec, d: &LineDerived) -> Domains {
    let (mut x, mut y) = (None, None);
    for s in &d.series {
        for run in &s.runs {
            for i in run.clone() {
                include(&mut x, s.x[i]);
                include(&mut y, s.y[i]);
            }
        }
    }
    if spec.y.zero == Some(true)
        && y_scale(spec) == ScaleKind::Linear
        && let Some(r) = y.as_mut()
    {
        *r = (r.0.min(0.0), r.1.max(0.0));
    }
    Domains::new(x, y)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::single_range_in_vec_init)]

    use serde_json::{Value, json};

    use super::*;
    use crate::spec::parse_value;

    const NAN: f64 = f64::NAN;
    const INF: f64 = f64::INFINITY;

    fn ds(x: Column, y: &[f64]) -> DataSet {
        DataSet::from_columns(
            "d",
            vec![
                ("x".to_string(), x),
                ("y".to_string(), Column::F64(y.to_vec())),
            ],
        )
        .unwrap()
    }

    fn f(x: &[f64], y: &[f64]) -> DataSet {
        ds(Column::F64(x.to_vec()), y)
    }

    fn spec_of(n: usize, x: Value, y: Value) -> Value {
        let series: Vec<Value> = (0..n)
            .map(|i| json!({ "id": format!("s{i}"), "data": { "$data": i } }))
            .collect();
        json!({ "type": "line", "x": x, "y": y, "series": series })
    }

    fn parse(v: Value, data: &[DataSet]) -> LineSpec {
        parse_value(v, data).unwrap()
    }

    fn plain(data: &[DataSet]) -> (LineSpec, Transformed<LineDerived>) {
        run(data, json!({ "field": "x" }), json!({ "field": "y" }))
    }

    fn run(data: &[DataSet], x: Value, y: Value) -> (LineSpec, Transformed<LineDerived>) {
        let spec = parse(spec_of(data.len(), x, y), data);
        let t = transform(&spec, data).unwrap();
        (spec, t)
    }

    #[test]
    fn two_series_different_lengths() {
        let data = [
            f(&[0.0, 1.0, 2.0], &[1.0, 2.0, 3.0]),
            f(&[5.0, 9.0], &[7.0, 8.0]),
        ];
        let (spec, t) = plain(&data);
        assert_eq!(t.derived.series.len(), 2);
        assert_eq!(t.derived.series[0].x, [0.0, 1.0, 2.0]);
        assert_eq!(t.derived.series[1].x, [5.0, 9.0]);
        assert_eq!(t.derived.series[1].runs, [0..2]);
        assert!(t.warnings.is_empty());
        let d = domains(&spec, &t.derived);
        assert_eq!((d.x, d.y), (Some((0.0, 9.0)), Some((1.0, 8.0))));
        assert!(d.nice_x && d.nice_y);
    }

    #[test]
    fn gaps_split_runs() {
        let data = [f(
            &[0.0, 1.0, 2.0, 3.0, 4.0, 5.0],
            &[1.0, NAN, 3.0, 4.0, NAN, 6.0],
        )];
        let (_, t) = plain(&data);
        assert_eq!(t.derived.series[0].runs, [0..1, 2..4, 5..6]);
        assert_eq!(t.derived.series[0].source_index, None);
        let data = [f(&[0.0, 1.0, 2.0, 3.0], &[INF, 2.0, -INF, 4.0])];
        let (_, t) = plain(&data);
        assert_eq!(t.derived.series[0].runs, [1..2, 3..4]);
    }

    #[test]
    fn unsorted_is_stable_sorted() {
        let data = [f(&[3.0, 1.0, 2.0, 1.0], &[10.0, 20.0, 30.0, 40.0])];
        let (_, t) = plain(&data);
        let s = &t.derived.series[0];
        assert_eq!(s.x, [1.0, 1.0, 2.0, 3.0]);
        assert_eq!(s.y, [20.0, 40.0, 30.0, 10.0]);
        assert_eq!(s.source_index, Some(vec![1, 3, 2, 0]));
        assert_eq!(s.runs, [0..4]);
        assert!(t.warnings.is_empty());
    }

    #[test]
    fn negative_zero_counts_as_unsorted() {
        let data = [f(&[0.0, -0.0], &[1.0, 2.0])];
        let (_, t) = plain(&data);
        let s = &t.derived.series[0];
        assert!(s.x[0].is_sign_negative() && s.x[1].is_sign_positive());
        assert_eq!(s.source_index, Some(vec![1, 0]));
    }

    #[test]
    fn nan_x() {
        let data = [f(&[1.0, NAN, 3.0, 4.0], &[1.0, 2.0, 3.0, 4.0])];
        let (_, t) = plain(&data);
        let s = &t.derived.series[0];
        assert_eq!(s.runs, [0..1, 2..4]);
        assert_eq!(s.source_index, None);
        assert_eq!(s.x.len(), 4);

        let data = [f(&[3.0, NAN, 1.0], &[1.0, 2.0, 3.0])];
        let (_, t) = plain(&data);
        let s = &t.derived.series[0];
        assert_eq!(s.x, [1.0, 3.0]);
        assert_eq!(s.source_index, Some(vec![2, 0]));
        assert_eq!(s.runs, [0..2]);
    }

    #[test]
    fn unsorted_keeps_missing_y_as_gap() {
        let data = [f(&[3.0, 1.0, 2.0], &[1.0, NAN, 3.0])];
        let (_, t) = plain(&data);
        let s = &t.derived.series[0];
        assert_eq!(s.y.len(), 3);
        assert_eq!(s.runs, [1..3]);
    }

    #[test]
    fn domains_use_run_points_only() {
        let data = [f(&[0.0, 100.0, 2.0], &[1.0, NAN, 3.0])];
        let (spec, t) = plain(&data);
        let d = domains(&spec, &t.derived);
        assert_eq!((d.x, d.y), (Some((0.0, 2.0)), Some((1.0, 3.0))));
    }

    #[test]
    fn log_y_gaps_and_warning() {
        let y = json!({ "field": "y", "scale": "log" });
        let x = json!({ "field": "x" });
        let one = f(&[0.0, 1.0, 2.0, 3.0], &[1.0, 0.0, -2.0, 4.0]);
        let (_, t) = run(std::slice::from_ref(&one), x.clone(), y.clone());
        assert_eq!(t.derived.series[0].runs, [0..1, 3..4]);
        assert_eq!(
            t.warnings,
            [ChartWarning {
                code: "W010",
                path: "y".into(),
                message: "2 values ≤ 0 on a log axis drawn as gaps".into(),
            }]
        );
        let two = f(&[0.0, 1.0], &[5.0, -1.0]);
        let (_, t) = run(&[one, two], x, y);
        assert_eq!(t.warnings.len(), 1);
        assert_eq!(
            t.warnings[0].message,
            "3 values ≤ 0 on a log axis drawn as gaps"
        );
    }

    #[test]
    fn log_x_and_y_count_each_point_once() {
        let data = [f(&[0.0, 1.0, 2.0], &[0.0, 1.0, 2.0])];
        let (_, t) = run(
            &data,
            json!({ "field": "x", "scale": "log" }),
            json!({ "field": "y", "scale": "log" }),
        );
        assert_eq!(t.warnings.len(), 1);
        assert_eq!(t.warnings[0].path, "x, y");
        assert_eq!(
            t.warnings[0].message,
            "1 values ≤ 0 on a log axis drawn as gaps"
        );
        assert_eq!(t.derived.series[0].runs, [1..3]);

        // Non-finite points are missing but not counted.
        let data = [f(&[1.0, 2.0], &[NAN, -1.0])];
        let (_, t) = run(
            &data,
            json!({ "field": "x" }),
            json!({ "field": "y", "scale": "log" }),
        );
        assert_eq!(t.warnings[0].path, "y");
        assert_eq!(
            t.warnings[0].message,
            "1 values ≤ 0 on a log axis drawn as gaps"
        );
    }

    #[test]
    fn x_scale_resolution() {
        let time = || ds(Column::Time(vec![1.0, 2.0]), &[1.0, 2.0]);
        let num = || f(&[1.0, 2.0], &[1.0, 2.0]);
        let x = json!({ "field": "x" });
        let y = json!({ "field": "y" });
        let kind = |data: &[DataSet], x: Value| {
            let spec = parse(spec_of(data.len(), x, y.clone()), data);
            resolve_x_scale(&spec, data)
        };
        assert_eq!(kind(&[time(), time()], x.clone()), ScaleKind::Time);
        assert_eq!(kind(&[num(), num()], x.clone()), ScaleKind::Linear);
        assert_eq!(kind(&[], x.clone()), ScaleKind::Linear);
        assert_eq!(
            kind(&[time()], json!({ "field": "x", "scale": "log" })),
            ScaleKind::Log
        );
        assert_eq!(
            kind(&[time(), num()], json!({ "field": "x", "scale": "linear" })),
            ScaleKind::Linear
        );
    }

    #[test]
    fn y_zero() {
        let y_of = |vals: &[f64], y: Value| {
            let data = [f(&[0.0, 1.0], vals)];
            let (spec, t) = run(&data, json!({ "field": "x" }), y);
            domains(&spec, &t.derived).y
        };
        let base = |zero: Option<bool>, scale: &str| {
            let mut v = json!({ "field": "y", "scale": scale });
            if let Some(z) = zero {
                v["zero"] = json!(z);
            }
            v
        };
        assert_eq!(y_of(&[5.0, 10.0], base(None, "linear")), Some((5.0, 10.0)));
        assert_eq!(
            y_of(&[5.0, 10.0], base(Some(true), "linear")),
            Some((0.0, 10.0))
        );
        assert_eq!(
            y_of(&[-10.0, -5.0], base(Some(true), "linear")),
            Some((-10.0, 0.0))
        );
        assert_eq!(
            y_of(&[5.0, 10.0], base(Some(true), "log")),
            Some((5.0, 10.0))
        );
    }

    #[test]
    fn empty_and_single_domains() {
        let (spec, t) = plain(&[]);
        let d = domains(&spec, &t.derived);
        assert_eq!((d.x, d.y), (None, None));

        let data = [f(&[0.0, 1.0], &[NAN, NAN])];
        let (spec, t) = plain(&data);
        let d = domains(&spec, &t.derived);
        assert_eq!((d.x, d.y), (None, None));

        let data = [f(&[4.0], &[7.0])];
        let (spec, t) = plain(&data);
        let d = domains(&spec, &t.derived);
        assert_eq!((d.x, d.y), (Some((4.0, 4.0)), Some((7.0, 7.0))));

        // zero-width with y.zero still yields no domain when nothing is drawn
        let data = [f(&[], &[])];
        let (spec, t) = run(
            &data,
            json!({ "field": "x" }),
            json!({ "field": "y", "zero": true }),
        );
        let s = &t.derived.series[0];
        assert!(s.x.is_empty() && s.runs.is_empty() && s.source_index.is_none());
        assert_eq!(domains(&spec, &t.derived).y, None);
    }
}
