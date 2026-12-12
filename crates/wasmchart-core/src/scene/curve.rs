//! The polylines behind [`Curve::Step`](super::Curve::Step) and
//! [`Curve::Monotone`](super::Curve::Monotone) (X6). Pixel space, `f64` maths, `f32` output.

use super::geom::Pt;

/// Samples per interval of a monotone curve.
pub(super) const MONOTONE_STEPS: usize = 16;

/// d3 `curveStepAfter`: `(x_i, y_i)`, `(x_{i+1}, y_i)` for each interval, then the last point.
pub(super) fn step_after(pts: &[Pt]) -> Vec<Pt> {
    let mut out = Vec::with_capacity(pts.len() * 2 - 1);
    for w in pts.windows(2) {
        out.push(w[0]);
        out.push(Pt::new(w[1].x, w[0].y));
    }
    out.push(pts[pts.len() - 1]);
    out
}

fn sign(v: f64) -> f64 {
    if v < 0.0 { -1.0 } else { 1.0 }
}

/// d3 `curveMonotoneX`: Fritsch-Carlson tangents (dy/dx) at each point, d3's endpoint rule, and
/// each interval's cubic Hermite sampled at [`MONOTONE_STEPS`] equal steps in t. Two points
/// give the straight segment sampled the same way. An interval with dx = 0 has tangent 0 at
/// both ends.
pub(super) fn monotone_x(pts: &[Pt]) -> Vec<Pt> {
    let n = pts.len();
    let p: Vec<(f64, f64)> = pts
        .iter()
        .map(|q| (f64::from(q.x), f64::from(q.y)))
        .collect();
    let h: Vec<f64> = p.windows(2).map(|w| w[1].0 - w[0].0).collect();
    // Secant slope of each interval; `None` when dx = 0.
    let s: Vec<Option<f64>> = p
        .windows(2)
        .zip(&h)
        .map(|(w, &h)| (h != 0.0).then(|| (w[1].1 - w[0].1) / h))
        .collect();

    let mut t = vec![0.0f64; n];
    if n == 2 {
        // Straight segment: both tangents are the secant slope.
        let k = s[0].unwrap_or(0.0);
        t = vec![k, k];
    } else {
        for i in 1..n - 1 {
            if let (Some(s0), Some(s1)) = (s[i - 1], s[i]) {
                let pp = (s0 * h[i] + s1 * h[i - 1]) / (h[i - 1] + h[i]);
                t[i] = (sign(s0) + sign(s1)) * s0.abs().min(s1.abs()).min(0.5 * pp.abs());
                if !t[i].is_finite() {
                    t[i] = 0.0;
                }
            }
        }
        // d3's endpoint rule: slope2.
        if let Some(s0) = s[0] {
            t[0] = (3.0 * s0 - t[1]) / 2.0;
        }
        if let Some(sl) = s[n - 2] {
            t[n - 1] = (3.0 * sl - t[n - 2]) / 2.0;
        }
    }

    let mut out = Vec::with_capacity(1 + MONOTONE_STEPS * (n - 1));
    out.push(pts[0]);
    for i in 0..n - 1 {
        let ((x0, y0), (x1, y1)) = (p[i], p[i + 1]);
        let (m0, m1) = if s[i].is_none() {
            (0.0, 0.0)
        } else {
            (t[i], t[i + 1])
        };
        let dx = x1 - x0;
        for k in 1..=MONOTONE_STEPS {
            if k == MONOTONE_STEPS {
                out.push(pts[i + 1]);
                break;
            }
            let u = k as f64 / MONOTONE_STEPS as f64;
            let (u2, u3) = (u * u, u * u * u);
            let y = (2.0 * u3 - 3.0 * u2 + 1.0) * y0
                + (u3 - 2.0 * u2 + u) * dx * m0
                + (-2.0 * u3 + 3.0 * u2) * y1
                + (u3 - u2) * dx * m1;
            out.push(Pt::new((x0 + dx * u) as f32, y as f32));
        }
    }
    out
}
