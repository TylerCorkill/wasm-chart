//! Pixel snapping for crisp horizontal and vertical lines.

use super::geom::Pt;

/// Snaps a horizontal (`a.y == b.y`) or vertical (`a.x == b.x`) line to the device
/// pixel grid. Inputs and outputs are CSS px; `dpr` is the device pixel ratio.
///
/// Device width is `max(1, round(width * dpr))`. The perpendicular coordinate `c`
/// becomes `floor(c * dpr) + 0.5` when that width is odd, else `round(c * dpr)`, then is
/// divided by `dpr`. The returned width is `device_width / dpr`. Diagonal lines are
/// returned unchanged.
pub fn snap_line(a: Pt, b: Pt, width: f32, dpr: f32) -> (Pt, Pt, f32) {
    let horizontal = a.y == b.y;
    let vertical = a.x == b.x;
    if !horizontal && !vertical {
        return (a, b, width);
    }
    let dw = (width * dpr).round().max(1.0);
    let snap = |c: f32| {
        let d = c * dpr;
        let s = if dw % 2.0 == 1.0 {
            d.floor() + 0.5
        } else {
            d.round()
        };
        s / dpr
    };
    let out = if horizontal {
        let y = snap(a.y);
        (Pt::new(a.x, y), Pt::new(b.x, y))
    } else {
        let x = snap(a.x);
        (Pt::new(x, a.y), Pt::new(x, b.y))
    };
    (out.0, out.1, dw / dpr)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(y: f32, w: f32, dpr: f32) -> (f32, f32) {
        let (a, b, sw) = snap_line(Pt::new(0.0, y), Pt::new(10.0, y), w, dpr);
        assert_eq!(a.y, b.y);
        assert_eq!((a.x, b.x), (0.0, 10.0));
        (a.y, sw)
    }

    #[test]
    fn table_widths_and_dprs() {
        // (width, dpr, c, expected device c, expected device width), from the formula.
        let rows: &[(f32, f32, f32, f32, f32)] = &[
            (1.0, 1.0, 10.0, 10.5, 1.0),
            (1.0, 1.0, 10.7, 10.5, 1.0),
            (2.0, 1.0, 10.4, 10.0, 2.0),
            (2.0, 1.0, 10.6, 11.0, 2.0),
            (3.0, 1.0, 10.0, 10.5, 3.0),
            (1.0, 1.5, 10.0, 15.0, 2.0),
            (2.0, 1.5, 10.0, 15.5, 3.0),
            (3.0, 1.5, 10.0, 15.5, 5.0),
            (1.0, 2.0, 10.3, 21.0, 2.0),
            (2.0, 2.0, 10.3, 21.0, 4.0),
            (3.0, 2.0, 10.3, 21.0, 6.0),
            (1.0, 3.0, 10.0, 30.5, 3.0),
            (2.0, 3.0, 10.0, 30.0, 6.0),
            (3.0, 3.0, 10.0, 30.5, 9.0),
        ];
        for &(w, dpr, c, dev_c, dev_w) in rows {
            let (got_c, got_w) = h(c, w, dpr);
            assert!(
                (got_c - dev_c / dpr).abs() < 1e-5,
                "w={w} dpr={dpr} c={c}: {got_c}"
            );
            assert!(
                (got_w - dev_w / dpr).abs() < 1e-6,
                "w={w} dpr={dpr}: width {got_w}"
            );
        }
    }

    #[test]
    fn minimum_device_width_is_one() {
        let (_, sw) = h(5.0, 0.2, 1.0);
        assert_eq!(sw, 1.0);
    }

    #[test]
    fn vertical_snaps_x() {
        let (a, b, w) = snap_line(Pt::new(7.2, 0.0), Pt::new(7.2, 9.0), 1.0, 1.0);
        assert_eq!((a, b, w), (Pt::new(7.5, 0.0), Pt::new(7.5, 9.0), 1.0));
    }

    #[test]
    fn diagonal_unchanged() {
        let (a, b) = (Pt::new(0.3, 0.4), Pt::new(5.5, 9.1));
        assert_eq!(snap_line(a, b, 1.7, 2.0), (a, b, 1.7));
    }
}
