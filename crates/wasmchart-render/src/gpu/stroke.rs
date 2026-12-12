//! Stroke geometry for the GPU renderer: thick polylines with joins, caps and dashes (WART-25).
//!
//! A Path (or a Line, which is a two-point path) becomes one [`SegmentInstance`] per segment and
//! one [`JoinInstance`] per interior vertex that needs one. The segment pipeline draws each
//! segment as a quad of `width` CSS px; the join pipeline fills the wedge that opens on the
//! outside of every corner, so a solid opaque stroke matches Canvas2D and SVG.
//!
//! | Stroke | Drawn as |
//! |---|---|
//! | `Join::Round` | a 24-gon of radius `width / 2` at the vertex |
//! | `Join::Bevel` | the triangle between the vertex and the two outer corners |
//! | `Join::Miter` | the kite up to the miter point while `1 / sin(θ / 2) <= MITER_LIMIT` (4.0), else a bevel; `θ` is the interior angle between the two segments |
//! | `Cap::Square` | the end segments' quads reach `width / 2` past the path ends |
//! | `Cap::Round` | a round [`JoinInstance`] at each path end |
//!
//! Dashes live in a per-frame [`DashTable`] of up to 64 patterns per bind group (a uniform
//! array: it works on WebGL2, which has no storage buffers). An instance carries its table
//! index and its distance along the path, in CSS px, so the fragment shader computes
//! `(dist_start + t * length + offset) mod pattern_sum` and discards the gaps. Joins use the
//! same rule at their vertex distance.
//!
//! # Limitations
//!
//! - **Semi-transparent strokes.** Where a translucent thick stroke overlaps itself (inside a
//!   join, where a path crosses itself, and where a join meets its segments) the GPU blends
//!   twice; Canvas2D and SVG blend once. Opaque strokes are exact. Theme guides are opaque.
//! - **Draw order.** Within one run of consecutive Path and Line marks all segments are drawn
//!   before all joins and round caps, so overlaps between different marks of a run are not in
//!   mark order. The conformance cases never overlap marks.
//! - **Dashes.** Dash ends are butt (a hard `discard`, not anti-aliased): a dashed stroke
//!   has no caps, whatever `Stroke::cap` says, and a join is drawn only when its vertex
//!   lies inside a dash. Dashes restart for every Path mark. Patterns are in CSS px and do
//!   not scale with the device pixel ratio.
//! - **Precision.** `dist_start` is an `f32`: on paths longer than about 10^6 CSS px a dash
//!   boundary can be off by a fraction of a pixel.
//! - **Degenerate input.** Zero-length segments are dropped (no join across them); a path
//!   that doubles back on itself gets a join only when it is round; collinear segments get
//!   none. Closed paths are not supported.
//! - **Round joins** are polygons, so their edges are smoothed by MSAA only; without MSAA
//!   (1x fallback) they are not anti-aliased.

use std::collections::HashMap;

use wasmchart_core::scene::{Cap, Dash, Join, MITER_LIMIT, Pt, Stroke};

use super::batch::{FLAG_EXTEND_END, FLAG_EXTEND_START, SegmentInstance, pack_color};

/// Dash table index of a solid stroke.
pub const DASH_SOLID: u32 = u32::MAX;
/// Patterns per dash table (one uniform array, one bind group).
pub const DASH_TABLE_LEN: usize = 64;
/// Bytes of one table entry: `pattern: vec4`, `offset, total, count, pad: vec4`.
pub const DASH_ENTRY_BYTES: usize = 32;
/// Bytes of one dash table.
pub const DASH_TABLE_BYTES: usize = DASH_TABLE_LEN * DASH_ENTRY_BYTES;

/// Join kind: a disc (also used for round caps).
pub const JOIN_ROUND: u32 = 0;
/// Join kind: the triangle between the two outer corners and the vertex.
pub const JOIN_BEVEL: u32 = 1;
/// Join kind: the kite up to the miter point.
pub const JOIN_MITER: u32 = 2;

/// Most sides of the polygon that stands for a disc (and the vertices of a round join).
pub const ROUND_SIDES: u32 = 24;
/// Fewest sides of a disc.
const MIN_SIDES: u32 = 8;
/// A `JoinInstance::kind` holds the join kind in its low byte and, for a round join, the sides
/// of its polygon above that.
pub const KIND_MASK: u32 = 0xff;
/// Bit position of the sides in `JoinInstance::kind`.
pub const SIDES_SHIFT: u32 = 8;
/// Vertices of a bevel or miter join (a strip: outer corner, vertex, tip, outer corner).
pub const CORNER_VERTICES: u32 = 4;

/// Sides for the disc of a round join or cap of stroke width `width` (CSS px) at `dpr`: the
/// fewest whose polygon stays within 0.05 device px of the circle, at most [`ROUND_SIDES`]. A
/// wide disc (radius over 2 device px) keeps all of them.
pub fn round_sides(width: f32, dpr: f32) -> u32 {
    const TOLERANCE: f64 = 0.05;
    let r = f64::from(width) * f64::from(dpr) / 2.0;
    if !r.is_finite() || r > 2.0 {
        return ROUND_SIDES;
    }
    if r <= TOLERANCE {
        return MIN_SIDES;
    }
    // A polygon of n sides is `r * (1 - cos(pi / n))` inside the circle at its edge midpoints.
    let n = (std::f64::consts::PI / (1.0 - TOLERANCE / r).acos()).ceil();
    (n as u32).clamp(MIN_SIDES, ROUND_SIDES)
}

/// Interior angles with `|sin|` below this are collinear (or a reversal).
const COLLINEAR: f64 = 1e-4;

/// One join or round cap, 44 bytes: vertex `x, y`, incoming and outgoing unit directions,
/// `width` and `dist` (CSS px along the path at the vertex), RGBA8, `kind` and dash index.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct JoinInstance {
    /// Vertex x.
    pub x: f32,
    /// Vertex y.
    pub y: f32,
    /// Direction of the segment that arrives at the vertex.
    pub dir_in: [f32; 2],
    /// Direction of the segment that leaves it.
    pub dir_out: [f32; 2],
    /// Stroke width.
    pub width: f32,
    /// Distance along the path at the vertex.
    pub dist: f32,
    /// Packed straight RGBA8.
    pub color: u32,
    /// [`JOIN_ROUND`], [`JOIN_BEVEL`] or [`JOIN_MITER`].
    pub kind: u32,
    /// Dash table index, [`DASH_SOLID`] for none.
    pub dash: u32,
}

impl JoinInstance {
    /// Appends the 44 little-endian bytes.
    pub fn write(&self, out: &mut Vec<u8>) {
        for v in [
            self.x,
            self.y,
            self.dir_in[0],
            self.dir_in[1],
            self.dir_out[0],
            self.dir_out[1],
            self.width,
            self.dist,
        ] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for v in [self.color, self.kind, self.dash] {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
}

/// A dash pattern's place in the table: the index inside its 64-entry table and the table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DashId {
    /// Index within the batch's table, [`DASH_SOLID`] for a solid stroke.
    pub index: u32,
    /// Which table; `None` for a solid stroke.
    pub batch: Option<u32>,
}

/// The distinct dash patterns of one frame.
#[derive(Debug, Default)]
pub struct DashTable {
    /// `[p0, p1, p2, p3, offset, total, count]`, in table order.
    entries: Vec<[f32; 7]>,
    index: HashMap<[u32; 7], u32>,
}

impl DashTable {
    /// The id of `dash`, adding it when new. A missing or invalid pattern (not 2 or 4 entries,
    /// or an entry that is not a positive finite number, or a non-finite offset) is solid.
    pub fn id(&mut self, dash: Option<&Dash>) -> DashId {
        const SOLID: DashId = DashId {
            index: DASH_SOLID,
            batch: None,
        };
        let Some(d) = dash else {
            return SOLID;
        };
        let n = d.pattern.len();
        if (n != 2 && n != 4)
            || !d.offset.is_finite()
            || d.pattern.iter().any(|v| !v.is_finite() || *v <= 0.0)
        {
            return SOLID;
        }
        let mut e = [0.0f32; 7];
        e[..n].copy_from_slice(&d.pattern);
        e[4] = d.offset;
        e[5] = d.pattern.iter().sum();
        e[6] = n as f32;
        if !e[5].is_finite() {
            return SOLID;
        }
        let key = e.map(f32::to_bits);
        let global = match self.index.get(&key) {
            Some(g) => *g,
            None => {
                let g = self.entries.len() as u32;
                self.entries.push(e);
                self.index.insert(key, g);
                g
            }
        };
        DashId {
            index: global % DASH_TABLE_LEN as u32,
            batch: Some(global / DASH_TABLE_LEN as u32),
        }
    }

    /// Number of dash tables the frame needs.
    pub fn batches(&self) -> usize {
        self.entries.len().div_ceil(DASH_TABLE_LEN)
    }

    /// The bytes of table `batch`, zero padded to [`DASH_TABLE_BYTES`].
    pub fn table_bytes(&self, batch: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(DASH_TABLE_BYTES);
        let from = (batch * DASH_TABLE_LEN).min(self.entries.len());
        let to = (from + DASH_TABLE_LEN).min(self.entries.len());
        for e in &self.entries[from..to] {
            for v in e {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&0f32.to_le_bytes());
        }
        out.resize(DASH_TABLE_BYTES, 0);
        out
    }
}

/// The join `kind` between a segment with unit direction `d_in` and the next with `d_out`, or
/// `None` when nothing needs drawing there.
pub fn join_kind(d_in: [f64; 2], d_out: [f64; 2], join: Join) -> Option<u32> {
    let cross = d_in[0] * d_out[1] - d_in[1] * d_out[0];
    let dot = d_in[0] * d_out[0] + d_in[1] * d_out[1];
    if cross.abs() < COLLINEAR {
        // Collinear continues the stroke; a reversal has no outer corner, so only a disc shows.
        return (dot < 0.0 && join == Join::Round).then_some(JOIN_ROUND);
    }
    match join {
        Join::Round => Some(JOIN_ROUND),
        Join::Bevel => Some(JOIN_BEVEL),
        Join::Miter => {
            // sin(θ / 2) of the interior angle θ between the segments.
            let half_sin = ((1.0 + dot) / 2.0).max(0.0).sqrt();
            if half_sin > 0.0 && 1.0 / half_sin <= f64::from(MITER_LIMIT) {
                Some(JOIN_MITER)
            } else {
                Some(JOIN_BEVEL)
            }
        }
    }
}

/// Appends the segments and joins of the polyline `pts` stroked with `stroke`; `dash` and
/// `batch` come from [`DashTable::id`]. Segments and joins are tagged with their dash batch.
pub fn stroke_polyline(
    pts: &[Pt],
    stroke: &Stroke,
    dash: u32,
    batch: Option<u32>,
    segments: &mut Vec<(Option<u32>, SegmentInstance)>,
    joins: &mut Vec<(Option<u32>, JoinInstance)>,
) {
    // Drop zero-length segments so every remaining one has a direction.
    let mut p: Vec<Pt> = Vec::with_capacity(pts.len());
    for q in pts {
        if p.last().is_none_or(|l| l.x != q.x || l.y != q.y) {
            p.push(*q);
        }
    }
    if p.len() < 2 {
        return;
    }
    let color = pack_color(stroke.color);
    let solid = dash == DASH_SOLID;
    let last = p.len() - 2;
    let mut dist = 0.0f64;
    let mut prev: Option<[f64; 2]> = None;
    for (i, w) in p.windows(2).enumerate() {
        let (a, b) = (w[0], w[1]);
        let (dx, dy) = (
            f64::from(b.x) - f64::from(a.x),
            f64::from(b.y) - f64::from(a.y),
        );
        let len = dx.hypot(dy);
        let dir = [dx / len, dy / len];
        let mut flags = 0;
        if solid && stroke.cap == Cap::Square {
            if i == 0 {
                flags |= FLAG_EXTEND_START;
            }
            if i == last {
                flags |= FLAG_EXTEND_END;
            }
        }
        segments.push((
            batch,
            SegmentInstance {
                ax: a.x,
                ay: a.y,
                bx: b.x,
                by: b.y,
                width: stroke.width,
                color,
                dist_start: dist as f32,
                flags,
                dash,
            },
        ));
        let join = |kind: u32, dir_in: [f64; 2], dir_out: [f64; 2], at: Pt, dist: f64| {
            (
                batch,
                JoinInstance {
                    x: at.x,
                    y: at.y,
                    dir_in: dir_in.map(|v| v as f32),
                    dir_out: dir_out.map(|v| v as f32),
                    width: stroke.width,
                    dist: dist as f32,
                    color,
                    kind,
                    dash,
                },
            )
        };
        match prev {
            Some(d_in) => {
                if let Some(kind) = join_kind(d_in, dir, stroke.join) {
                    joins.push(join(kind, d_in, dir, a, dist));
                }
            }
            None if solid && stroke.cap == Cap::Round => {
                joins.push(join(JOIN_ROUND, dir, dir, a, dist));
            }
            None => {}
        }
        if i == last && solid && stroke.cap == Cap::Round {
            joins.push(join(JOIN_ROUND, dir, dir, b, dist + len));
        }
        prev = Some(dir);
        dist += len;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmchart_core::scene::Color;

    fn stroke(join: Join, cap: Cap, dash: Option<Dash>) -> Stroke {
        Stroke {
            color: Color::rgb(0, 114, 178),
            width: 8.0,
            dash,
            join,
            cap,
            snap: false,
        }
    }

    fn run(pts: &[Pt], s: &Stroke) -> (Vec<SegmentInstance>, Vec<JoinInstance>) {
        let mut table = DashTable::default();
        let id = table.id(s.dash.as_ref());
        let (mut segs, mut joins) = (Vec::new(), Vec::new());
        stroke_polyline(pts, s, id.index, id.batch, &mut segs, &mut joins);
        (
            segs.into_iter().map(|(_, s)| s).collect(),
            joins.into_iter().map(|(_, j)| j).collect(),
        )
    }

    /// Unit direction at `deg` degrees (y down).
    fn dir(deg: f64) -> [f64; 2] {
        let r = deg.to_radians();
        [r.cos(), r.sin()]
    }

    fn pt(x: f32, y: f32) -> Pt {
        Pt::new(x, y)
    }

    #[test]
    fn miter_limit_follows_the_interior_angle() {
        // Interior angle θ between the segments is 180° minus the turn.
        let kind = |theta: f64| join_kind(dir(0.0), dir(180.0 - theta), Join::Miter);
        assert_eq!(kind(90.0), Some(JOIN_MITER));
        assert_eq!(kind(30.0), Some(JOIN_MITER)); // 1 / sin(15°) = 3.86
        assert_eq!(kind(28.0), Some(JOIN_BEVEL)); // 1 / sin(14°) = 4.13
        assert_eq!(kind(10.0), Some(JOIN_BEVEL)); // 1 / sin(5°) = 11.5
        // Exactly at the limit: 1 / sin(θ / 2) = 4.
        let at_limit = 2.0 * (0.25f64).asin().to_degrees();
        assert_eq!(kind(at_limit + 1e-6), Some(JOIN_MITER));
        assert_eq!(kind(at_limit - 1e-3), Some(JOIN_BEVEL));
    }

    #[test]
    fn round_and_bevel_do_not_depend_on_the_angle() {
        for turn in [10.0, 90.0, 170.0] {
            assert_eq!(
                join_kind(dir(0.0), dir(turn), Join::Round),
                Some(JOIN_ROUND)
            );
            assert_eq!(
                join_kind(dir(0.0), dir(turn), Join::Bevel),
                Some(JOIN_BEVEL)
            );
        }
    }

    #[test]
    fn collinear_has_no_join_and_a_reversal_only_a_round_one() {
        for join in [Join::Miter, Join::Round, Join::Bevel] {
            assert_eq!(join_kind(dir(0.0), dir(0.0), join), None);
            assert_eq!(join_kind(dir(0.0), dir(0.00001), join), None);
        }
        assert_eq!(
            join_kind(dir(0.0), dir(180.0), Join::Round),
            Some(JOIN_ROUND)
        );
        assert_eq!(join_kind(dir(0.0), dir(180.0), Join::Miter), None);
        assert_eq!(join_kind(dir(0.0), dir(180.0), Join::Bevel), None);
    }

    #[test]
    fn a_polyline_has_one_segment_per_edge_and_one_join_per_corner() {
        let s = stroke(Join::Miter, Cap::Butt, None);
        let pts = [pt(0.0, 0.0), pt(10.0, 0.0), pt(10.0, 10.0), pt(20.0, 10.0)];
        let (segs, joins) = run(&pts, &s);
        assert_eq!(segs.len(), 3);
        assert_eq!(joins.len(), 2);
        assert_eq!(
            segs.iter().map(|s| s.dist_start).collect::<Vec<_>>(),
            [0.0, 10.0, 20.0]
        );
        assert!(segs.iter().all(|s| s.dash == DASH_SOLID && s.flags == 0));
        assert_eq!((joins[0].x, joins[0].y, joins[0].dist), (10.0, 0.0, 10.0));
        assert_eq!(joins[0].dir_in, [1.0, 0.0]);
        assert_eq!(joins[0].dir_out, [0.0, 1.0]);
        assert_eq!(joins[1].kind, JOIN_MITER);
    }

    #[test]
    fn zero_length_segments_are_dropped_without_a_join_across_them() {
        let s = stroke(Join::Round, Cap::Butt, None);
        let pts = [pt(0.0, 0.0), pt(10.0, 0.0), pt(10.0, 0.0), pt(20.0, 0.0)];
        let (segs, joins) = run(&pts, &s);
        assert_eq!(segs.len(), 2);
        assert!(joins.is_empty(), "collinear after the duplicate is dropped");
        assert!(run(&[pt(1.0, 1.0), pt(1.0, 1.0)], &s).0.is_empty());
    }

    #[test]
    fn square_caps_extend_the_end_segments_and_round_caps_add_discs() {
        let pts = [pt(0.0, 0.0), pt(10.0, 0.0), pt(10.0, 10.0)];
        let (segs, joins) = run(&pts, &stroke(Join::Bevel, Cap::Square, None));
        assert_eq!(segs[0].flags, FLAG_EXTEND_START);
        assert_eq!(segs[1].flags, FLAG_EXTEND_END);
        assert_eq!(joins.len(), 1);
        let (segs, joins) = run(&pts, &stroke(Join::Bevel, Cap::Round, None));
        assert!(segs.iter().all(|s| s.flags == 0));
        let round: Vec<_> = joins.iter().filter(|j| j.kind == JOIN_ROUND).collect();
        assert_eq!(round.len(), 2);
        assert_eq!((round[0].x, round[0].y), (0.0, 0.0));
        assert_eq!((round[1].x, round[1].y), (10.0, 10.0));
        assert_eq!(round[1].dist, 20.0);
        // A single Line gets a flag on both ends, or both caps.
        let (segs, _) = run(&pts[..2], &stroke(Join::Miter, Cap::Square, None));
        assert_eq!(segs[0].flags, FLAG_EXTEND_START | FLAG_EXTEND_END);
    }

    #[test]
    fn dashed_strokes_are_butt_capped() {
        let d = Dash::new(vec![6.0, 4.0], 0.0).unwrap();
        let pts = [pt(0.0, 0.0), pt(10.0, 0.0), pt(10.0, 10.0)];
        for cap in [Cap::Round, Cap::Square] {
            let (segs, joins) = run(&pts, &stroke(Join::Round, cap, Some(d.clone())));
            assert!(segs.iter().all(|s| s.flags == 0 && s.dash == 0));
            assert_eq!(joins.len(), 1, "only the corner, no caps");
        }
    }

    #[test]
    fn dash_tables_dedupe_and_split_every_64_patterns() {
        let mut t = DashTable::default();
        let dash = |n: f32| Dash::new(vec![n, 2.0], 0.0).unwrap();
        let a = t.id(Some(&dash(1.0)));
        assert_eq!(t.id(Some(&dash(1.0))), a);
        assert_eq!(
            a,
            DashId {
                index: 0,
                batch: Some(0)
            }
        );
        // Offsets make patterns distinct.
        let off = Dash::new(vec![1.0, 2.0], 3.0).unwrap();
        assert_eq!(t.id(Some(&off)).index, 1);
        for n in 2..64 {
            t.id(Some(&dash(n as f32)));
        }
        assert_eq!(t.batches(), 1);
        let next = t.id(Some(&dash(100.0)));
        assert_eq!(
            next,
            DashId {
                index: 0,
                batch: Some(1)
            }
        );
        assert_eq!(t.batches(), 2);
        assert_eq!(t.table_bytes(0).len(), DASH_TABLE_BYTES);
        assert_eq!(t.table_bytes(1).len(), DASH_TABLE_BYTES);
        assert_eq!(
            t.id(None),
            DashId {
                index: DASH_SOLID,
                batch: None
            }
        );
    }

    #[test]
    fn invalid_dashes_are_solid() {
        let mut t = DashTable::default();
        let solid = DashId {
            index: DASH_SOLID,
            batch: None,
        };
        for pattern in [
            vec![],
            vec![1.0],
            vec![1.0, 2.0, 3.0],
            vec![0.0, 2.0],
            vec![f32::NAN, 1.0],
        ] {
            let d = Dash {
                pattern,
                offset: 0.0,
            };
            assert_eq!(t.id(Some(&d)), solid);
        }
        let d = Dash {
            pattern: vec![1.0, 1.0],
            offset: f32::INFINITY,
        };
        assert_eq!(t.id(Some(&d)), solid);
        assert_eq!(t.batches(), 0);
    }

    #[test]
    fn dash_entry_layout() {
        let mut t = DashTable::default();
        t.id(Some(&Dash::new(vec![2.0, 2.0, 8.0, 2.0], 1.5).unwrap()));
        let b = t.table_bytes(0);
        let f = |i: usize| f32::from_le_bytes(b[i * 4..i * 4 + 4].try_into().unwrap());
        assert_eq!([f(0), f(1), f(2), f(3)], [2.0, 2.0, 8.0, 2.0]);
        assert_eq!([f(4), f(5), f(6), f(7)], [1.5, 14.0, 4.0, 0.0]);
        assert!(b[DASH_ENTRY_BYTES..].iter().all(|v| *v == 0));
    }

    #[test]
    fn round_sides_keep_the_polygon_within_a_twentieth_of_a_pixel() {
        for (width, dpr) in [(0.01, 1.0), (1.0, 1.0), (2.0, 1.0), (2.0, 2.0), (4.0, 1.0)] {
            let n = round_sides(width, dpr);
            let r = f64::from(width * dpr) / 2.0;
            assert!((MIN_SIDES..=ROUND_SIDES).contains(&n));
            assert!(r * (1.0 - (std::f64::consts::PI / f64::from(n)).cos()) <= 0.05 + 1e-9);
        }
        // The 2 px chart line is a 10-gon at DPR 1, a 15-gon at DPR 2.
        assert_eq!((round_sides(2.0, 1.0), round_sides(2.0, 2.0)), (10, 15));
        // Wide discs, and anything not a number, keep every side.
        assert_eq!(round_sides(8.0, 1.0), ROUND_SIDES);
        assert_eq!(round_sides(f32::NAN, 1.0), ROUND_SIDES);
        assert_eq!(round_sides(f32::INFINITY, 1.0), ROUND_SIDES);
    }

    #[test]
    fn join_instance_layout() {
        let j = JoinInstance {
            x: 1.0,
            y: 2.0,
            dir_in: [3.0, 4.0],
            dir_out: [5.0, 6.0],
            width: 7.0,
            dist: 8.0,
            color: 0x0403_0201,
            kind: JOIN_MITER,
            dash: 9,
        };
        let mut b = Vec::new();
        j.write(&mut b);
        assert_eq!(b.len(), super::super::batch::JOIN_STRIDE);
        let f = |i: usize| f32::from_le_bytes(b[i * 4..i * 4 + 4].try_into().unwrap());
        assert_eq!(
            (1..=8).map(|i| f(i - 1)).collect::<Vec<_>>(),
            (1..=8).map(|v| v as f32).collect::<Vec<_>>()
        );
        assert_eq!(&b[32..36], &[1, 2, 3, 4]);
        assert_eq!(&b[36..40], &JOIN_MITER.to_le_bytes());
        assert_eq!(&b[40..44], &9u32.to_le_bytes());
    }
}
