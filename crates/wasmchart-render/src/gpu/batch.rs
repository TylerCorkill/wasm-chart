//! Device-free batching: turns a [`Scene`] into packed instance data and a draw list.
//!
//! Rules (see the module docs of [`crate::gpu`]):
//! - Text marks and invalid marks (non-finite coordinates, a Path with fewer than 2 points, a
//!   Point with radius <= 0, a stroke whose width is not a positive finite number) are dropped
//!   before grouping.
//! - Each maximal run of consecutive marks that use the same pipeline is one draw call, so draw
//!   order is preserved. Path and Line share the segment pipeline; a run of them is drawn as all
//!   its segments, then all its joins and round caps (see [`super::stroke`]), so it costs two
//!   draws, plus one per extra 64 distinct dash patterns.
//! - Instance data of one pipeline lives in one or more *chunks*, each holding whole instances
//!   and at most `max_buffer_size` bytes. A run that crosses a chunk boundary becomes extra
//!   draws, one per chunk it touches.

use wasmchart_core::scene::{Color, Mark, Pt, Scene, Stroke, flatten, snap_line};

use super::stroke::{
    CORNER_VERTICES, DashId, DashTable, JOIN_ROUND, JoinInstance, KIND_MASK, SIDES_SHIFT,
    round_sides, stroke_polyline,
};

/// Bytes of one [`RectInstance`].
pub const RECT_STRIDE: usize = 20;
/// Bytes of one [`SegmentInstance`].
pub const SEGMENT_STRIDE: usize = 36;
/// Bytes of one [`JoinInstance`].
pub const JOIN_STRIDE: usize = 44;
/// Bytes of one [`PointInstance`].
pub const POINT_STRIDE: usize = 24;

/// Which pipeline draws an instance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Filled rectangles.
    Rect,
    /// Stroked segments (Path and Line marks).
    Segment,
    /// Circles.
    Point,
    /// Joins and round caps of stroked paths.
    Join,
}

impl Kind {
    /// Every kind, in the order the buffers are indexed.
    pub const ALL: [Kind; 4] = [Kind::Rect, Kind::Segment, Kind::Point, Kind::Join];

    /// Bytes per instance.
    pub const fn stride(self) -> usize {
        match self {
            Kind::Rect => RECT_STRIDE,
            Kind::Segment => SEGMENT_STRIDE,
            Kind::Point => POINT_STRIDE,
            Kind::Join => JOIN_STRIDE,
        }
    }

    /// Most vertices drawn per instance: every kind is a triangle strip (a join is a disc's
    /// polygon in zigzag order, or four corner points). A join draw may use fewer, see
    /// [`Draw::vertices`].
    pub const fn vertices(self) -> u32 {
        match self {
            Kind::Join => super::stroke::ROUND_SIDES,
            _ => 4,
        }
    }

    /// Index into per-kind arrays.
    pub const fn index(self) -> usize {
        match self {
            Kind::Rect => 0,
            Kind::Segment => 1,
            Kind::Point => 2,
            Kind::Join => 3,
        }
    }
}

/// `r | g << 8 | b << 16 | a << 24`: read by the GPU as `Unorm8x4`, i.e. straight RGBA.
pub fn pack_color(c: Color) -> u32 {
    u32::from(c.r) | u32::from(c.g) << 8 | u32::from(c.b) << 16 | u32::from(c.a) << 24
}

/// One rectangle, 20 bytes: `x, y, w, h` (CSS px, `w` and `h` non-negative) and RGBA8.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RectInstance {
    /// Left edge.
    pub x: f32,
    /// Top edge.
    pub y: f32,
    /// Width.
    pub w: f32,
    /// Height.
    pub h: f32,
    /// Packed straight RGBA8.
    pub color: u32,
}

/// One segment, 36 bytes: `ax, ay, bx, by, width` (CSS px), RGBA8, `dist_start` (CSS px along
/// its path), `flags` and the dash table index (`u32::MAX` is solid).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SegmentInstance {
    /// Start x.
    pub ax: f32,
    /// Start y.
    pub ay: f32,
    /// End x.
    pub bx: f32,
    /// End y.
    pub by: f32,
    /// Stroke width.
    pub width: f32,
    /// Packed straight RGBA8.
    pub color: u32,
    /// Cumulative length along the path up to `a`, in CSS px.
    pub dist_start: f32,
    /// [`FLAG_EXTEND_START`] and [`FLAG_EXTEND_END`]: the quad reaches `width / 2` past that end
    /// (square caps).
    pub flags: u32,
    /// Index into the dash table of the draw's batch; [`super::stroke::DASH_SOLID`] is solid.
    pub dash: u32,
}

/// Extend the quad past `a` by half the width.
pub const FLAG_EXTEND_START: u32 = 1;
/// Extend the quad past `b` by half the width.
pub const FLAG_EXTEND_END: u32 = 2;

/// One circle, 24 bytes: `x, y, radius, stroke_width` (CSS px) and fill and stroke RGBA8.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PointInstance {
    /// Centre x.
    pub x: f32,
    /// Centre y.
    pub y: f32,
    /// Radius of the circle edge.
    pub radius: f32,
    /// Outline width, centred on the edge; 0 for no outline.
    pub stroke_width: f32,
    /// Packed straight RGBA8 fill.
    pub fill: u32,
    /// Packed straight RGBA8 outline (the fill colour when there is no outline).
    pub stroke: u32,
}

fn put_f32(out: &mut Vec<u8>, v: f32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn put_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

impl RectInstance {
    /// Appends the 20 little-endian bytes.
    pub fn write(&self, out: &mut Vec<u8>) {
        for v in [self.x, self.y, self.w, self.h] {
            put_f32(out, v);
        }
        put_u32(out, self.color);
    }
}

impl SegmentInstance {
    /// Appends the 36 little-endian bytes.
    pub fn write(&self, out: &mut Vec<u8>) {
        for v in [self.ax, self.ay, self.bx, self.by, self.width] {
            put_f32(out, v);
        }
        put_u32(out, self.color);
        put_f32(out, self.dist_start);
        put_u32(out, self.flags);
        put_u32(out, self.dash);
    }
}

impl PointInstance {
    /// Appends the 24 little-endian bytes.
    pub fn write(&self, out: &mut Vec<u8>) {
        for v in [self.x, self.y, self.radius, self.stroke_width] {
            put_f32(out, v);
        }
        put_u32(out, self.fill);
        put_u32(out, self.stroke);
    }
}

/// One draw call: `count` instances of `kind` starting at instance `first` of chunk `chunk`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Draw {
    /// Pipeline.
    pub kind: Kind,
    /// Chunk of that pipeline's instance data.
    pub chunk: usize,
    /// First instance within the chunk.
    pub first: u32,
    /// Number of instances.
    pub count: u32,
    /// Vertices drawn per instance.
    pub vertices: u32,
    /// Which 64-pattern dash table the draw reads; `None` when none of its instances is dashed.
    pub dash_batch: Option<u32>,
    /// Every instance has alpha 1 (only tracked for strokes), so the draw may skip blending.
    pub opaque: bool,
}

/// The packed instance data of a scene and the draws, in draw order.
#[derive(Debug, Default)]
pub struct Batches {
    /// Per kind (see [`Kind::index`]): chunks of packed instances.
    pub chunks: [Vec<Vec<u8>>; 4],
    /// Draw list in draw order.
    pub draws: Vec<Draw>,
    /// Every distinct dash pattern of the frame; batch `n` is entries `64 * n..64 * (n + 1)`.
    pub dashes: DashTable,
}

impl Batches {
    /// Total instances over all draws.
    pub fn instances(&self) -> u32 {
        self.draws.iter().map(|d| d.count).sum()
    }
}

struct Builder {
    out: Batches,
    dpr: f32,
    max_instances: [usize; 4],
    /// Segments, then joins, of the run of Path and Line marks being collected.
    segments: Vec<(Option<u32>, SegmentInstance)>,
    joins: Vec<(Option<u32>, JoinInstance)>,
}

impl Builder {
    fn new(max_buffer_size: u64, dpr: f32) -> Builder {
        let cap = |stride: usize| {
            usize::try_from(max_buffer_size / stride as u64)
                .unwrap_or(usize::MAX)
                .max(1)
        };
        Builder {
            out: Batches::default(),
            dpr,
            max_instances: [
                cap(RECT_STRIDE),
                cap(SEGMENT_STRIDE),
                cap(POINT_STRIDE),
                cap(JOIN_STRIDE),
            ],
            segments: Vec::new(),
            joins: Vec::new(),
        }
    }

    /// Ends the current run of stroked marks: its segments, then its joins.
    fn flush_strokes(&mut self) {
        let segments = std::mem::take(&mut self.segments);
        for (batch, inst) in &segments {
            self.push(Kind::Segment, *batch, 4, inst.color >> 24 == 255, |o| {
                inst.write(o)
            });
        }
        let joins = std::mem::take(&mut self.joins);
        // One polygon size for the whole run: the finest one any of its discs needs. A run
        // without a round join draws only the four corner points.
        let widest = joins.iter().map(|(_, j)| j.width).fold(0.0, f32::max);
        let sides = round_sides(widest, self.dpr);
        let vertices = if joins.iter().any(|(_, j)| j.kind == JOIN_ROUND) {
            sides
        } else {
            CORNER_VERTICES
        };
        for (batch, inst) in &joins {
            let mut inst = *inst;
            inst.kind = (inst.kind & KIND_MASK) | sides << SIDES_SHIFT;
            self.push(Kind::Join, *batch, vertices, inst.color >> 24 == 255, |o| {
                inst.write(o)
            });
        }
        // Keep the allocations for the next run.
        (self.segments, self.joins) = (segments, joins);
        self.segments.clear();
        self.joins.clear();
    }

    /// Collects the segments and joins of one stroked polyline.
    fn stroke(&mut self, pts: &[Pt], stroke: &Stroke) {
        let DashId { index, batch } = self.out.dashes.id(stroke.dash.as_ref());
        stroke_polyline(
            pts,
            stroke,
            index,
            batch,
            &mut self.segments,
            &mut self.joins,
        );
    }

    /// Appends one instance of `kind` through `write`, extending the current draw when it is the
    /// same kind in the same chunk, else starting a new one.
    fn push(
        &mut self,
        kind: Kind,
        batch: Option<u32>,
        vertices: u32,
        opaque: bool,
        write: impl FnOnce(&mut Vec<u8>),
    ) {
        let k = kind.index();
        let stride = kind.stride();
        let chunks = &mut self.out.chunks[k];
        let full = chunks
            .last()
            .is_none_or(|c| c.len() / stride >= self.max_instances[k]);
        if full {
            chunks.push(Vec::new());
        }
        let chunk = chunks.len() - 1;
        let buf = &mut chunks[chunk];
        let index = (buf.len() / stride) as u32;
        write(buf);
        match self.out.draws.last_mut() {
            Some(d)
                if d.kind == kind
                    && d.chunk == chunk
                    && d.vertices == vertices
                    && d.opaque == opaque
                    && (batch.is_none() || d.dash_batch.is_none() || d.dash_batch == batch) =>
            {
                d.count += 1;
                d.dash_batch = d.dash_batch.or(batch);
            }
            _ => self.out.draws.push(Draw {
                kind,
                chunk,
                first: index,
                count: 1,
                vertices,
                dash_batch: batch,
                opaque,
            }),
        }
    }
}

fn stroke_ok(width: f32) -> bool {
    width.is_finite() && width > 0.0
}

/// Packs `scene` for a device pixel ratio of `dpr` (used to snap Lines whose stroke asks for it).
/// `max_buffer_size` bounds the bytes of every chunk.
pub fn build(scene: &Scene, dpr: f32, max_buffer_size: u64) -> Batches {
    let mut b = Builder::new(max_buffer_size, dpr);
    for mark in &scene.marks {
        if !mark.is_finite() {
            continue;
        }
        match mark {
            Mark::Rect { rect, fill, .. } => {
                b.flush_strokes();
                let (x0, y0, x1, y1) = rect.bounds();
                let inst = RectInstance {
                    x: x0,
                    y: y0,
                    w: x1 - x0,
                    h: y1 - y0,
                    color: pack_color(fill.color),
                };
                b.push(Kind::Rect, None, 4, false, |o| inst.write(o));
            }
            Mark::Path {
                pts, curve, stroke, ..
            } => {
                if pts.len() < 2 || !stroke_ok(stroke.width) {
                    continue;
                }
                b.stroke(&flatten(pts, *curve), stroke);
            }
            Mark::Line { a, b: end, stroke } => {
                if !stroke_ok(stroke.width) {
                    continue;
                }
                let (a, end, width) = if stroke.snap {
                    snap_line(*a, *end, stroke.width, dpr)
                } else {
                    (*a, *end, stroke.width)
                };
                let snapped = Stroke {
                    width,
                    ..stroke.clone()
                };
                b.stroke(&[a, end], &snapped);
            }
            Mark::Point {
                at, radius, style, ..
            } => {
                if *radius <= 0.0 {
                    continue;
                }
                b.flush_strokes();
                let fill = pack_color(style.fill);
                let (stroke_width, stroke) = match &style.stroke {
                    Some(s) if stroke_ok(s.width) => (s.width, pack_color(s.color)),
                    _ => (0.0, fill),
                };
                let inst = PointInstance {
                    x: at.x,
                    y: at.y,
                    radius: *radius,
                    stroke_width,
                    fill,
                    stroke,
                };
                b.push(Kind::Point, None, 4, false, |o| inst.write(o));
            }
            Mark::Text { .. } => {}
        }
    }
    b.flush_strokes();
    b.out
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmchart_core::scene::Anchor;
    use wasmchart_core::scene::{
        Cap, Curve, Dash, Fill, Font, HAlign, Join, PointStyle, Pt, Rect, Size, Stroke, TextRole,
        VAlign,
    };

    const RED: Color = Color::rgb(255, 0, 0);

    fn stroke(width: f32, snap: bool) -> Stroke {
        Stroke {
            color: Color {
                r: 1,
                g: 2,
                b: 3,
                a: 4,
            },
            width,
            dash: None,
            join: Join::Miter,
            cap: Cap::Butt,
            snap,
        }
    }

    fn rect(x: f32) -> Mark {
        Mark::Rect {
            rect: Rect::new(x, 2.0, 3.0, 4.0),
            fill: Fill { color: RED },
            hit: None,
        }
    }

    fn path(n: usize) -> Mark {
        Mark::Path {
            pts: (0..n).map(|i| Pt::new(i as f32, 1.0)).collect(),
            curve: Curve::Linear,
            stroke: stroke(2.0, false),
            hit: None,
        }
    }

    fn line(snap: bool) -> Mark {
        Mark::Line {
            a: Pt::new(0.0, 10.3),
            b: Pt::new(5.0, 10.3),
            stroke: stroke(1.0, snap),
        }
    }

    fn point(radius: f32) -> Mark {
        Mark::Point {
            at: Pt::new(7.0, 8.0),
            radius,
            style: PointStyle {
                fill: RED,
                stroke: None,
            },
            hit: None,
        }
    }

    fn text() -> Mark {
        Mark::Text {
            at: Pt::new(0.0, 0.0),
            text: "x".into(),
            font: Font {
                family: "sans-serif".into(),
                size: 12.0,
                weight: 400,
                italic: false,
            },
            anchor: Anchor {
                h: HAlign::Start,
                v: VAlign::Top,
            },
            color: RED,
            rotate_deg: 0.0,
            role: TextRole::Other,
        }
    }

    fn scene(marks: Vec<Mark>) -> Scene {
        let mut s = Scene::new(Size { w: 10.0, h: 10.0 }, Color::rgb(255, 255, 255));
        s.marks = marks;
        s
    }

    fn runs(b: &Batches) -> Vec<(Kind, u32)> {
        b.draws.iter().map(|d| (d.kind, d.count)).collect()
    }

    const BIG: u64 = 1 << 30;

    #[test]
    fn join_draws_use_as_many_vertices_as_their_discs_need() {
        let round = |width: f32, join: Join| Mark::Path {
            pts: vec![Pt::new(0.0, 0.0), Pt::new(5.0, 0.0), Pt::new(5.0, 5.0)],
            curve: Curve::Linear,
            stroke: Stroke {
                join,
                ..stroke(width, false)
            },
            hit: None,
        };
        let joins = |m: Mark, dpr: f32| {
            let b = build(&scene(vec![m]), dpr, BIG);
            let d = b.draws.iter().find(|d| d.kind == Kind::Join).unwrap();
            (d.vertices, b.chunks[Kind::Join.index()][0].clone())
        };
        let kind_of = |bytes: &[u8]| u32::from_le_bytes(bytes[36..40].try_into().unwrap());
        // A 2 px round join: a 10-gon, its sides next to the kind.
        let (v, bytes) = joins(round(2.0, Join::Round), 1.0);
        assert_eq!(v, 10);
        assert_eq!(kind_of(&bytes), JOIN_ROUND | 10 << SIDES_SHIFT);
        // At DPR 2 the disc is wider on the device: a 15-gon.
        assert_eq!(joins(round(2.0, Join::Round), 2.0).0, 15);
        // A wide stroke keeps every side, a bevel or miter needs only the four corners.
        assert_eq!(joins(round(8.0, Join::Round), 1.0).0, 24);
        assert_eq!(joins(round(8.0, Join::Bevel), 1.0).0, CORNER_VERTICES);
    }

    #[test]
    fn consecutive_same_kind_marks_are_one_draw() {
        let b = build(&scene(vec![rect(0.0), rect(1.0), rect(2.0)]), 1.0, BIG);
        assert_eq!(runs(&b), [(Kind::Rect, 3)]);
        assert_eq!(b.chunks[Kind::Rect.index()][0].len(), 3 * RECT_STRIDE);
    }

    #[test]
    fn draw_order_is_preserved_across_kinds() {
        let b = build(
            &scene(vec![rect(0.0), path(3), line(false), point(2.0), rect(1.0)]),
            1.0,
            BIG,
        );
        assert_eq!(
            runs(&b),
            [
                (Kind::Rect, 1),
                (Kind::Segment, 3), // 2 from the path, 1 from the line
                (Kind::Point, 1),
                (Kind::Rect, 1),
            ]
        );
        // The two rect runs share one chunk: the second starts at instance 1.
        assert_eq!(b.draws[3].first, 1);
        assert_eq!(b.instances(), 6);
    }

    #[test]
    fn text_and_invalid_marks_are_dropped_and_runs_merge_across_them() {
        let nan = Mark::Rect {
            rect: Rect {
                x: f32::NAN,
                y: 0.0,
                w: 1.0,
                h: 1.0,
            },
            fill: Fill { color: RED },
            hit: None,
        };
        let zero_width = Mark::Line {
            a: Pt::new(0.0, 0.0),
            b: Pt::new(1.0, 1.0),
            stroke: stroke(0.0, false),
        };
        let b = build(
            &scene(vec![
                rect(0.0),
                text(),
                nan,
                path(1),
                point(0.0),
                point(-1.0),
                zero_width,
                rect(1.0),
            ]),
            1.0,
            BIG,
        );
        assert_eq!(runs(&b), [(Kind::Rect, 2)]);
    }

    #[test]
    fn a_path_of_n_points_is_n_minus_one_segments() {
        let b = build(&scene(vec![path(1001)]), 1.0, BIG);
        assert_eq!(runs(&b), [(Kind::Segment, 1000)]);
    }

    #[test]
    fn rect_packing_is_little_endian_and_flips_negative_extents() {
        let m = Mark::Rect {
            rect: Rect {
                x: 10.0,
                y: 20.0,
                w: -4.0,
                h: 5.0,
            },
            fill: Fill {
                color: Color {
                    r: 0x11,
                    g: 0x22,
                    b: 0x33,
                    a: 0x44,
                },
            },
            hit: None,
        };
        let b = build(&scene(vec![m]), 1.0, BIG);
        let mut want = Vec::new();
        for v in [6.0f32, 20.0, 4.0, 5.0] {
            want.extend_from_slice(&v.to_le_bytes());
        }
        want.extend_from_slice(&[0x11, 0x22, 0x33, 0x44]);
        assert_eq!(b.chunks[0][0], want);
        assert_eq!(
            pack_color(Color {
                r: 1,
                g: 2,
                b: 3,
                a: 4
            }),
            0x0403_0201
        );
    }

    #[test]
    fn segment_and_point_layouts() {
        let b = build(&scene(vec![path(2), point(2.5)]), 1.0, BIG);
        let seg = &b.chunks[Kind::Segment.index()][0];
        assert_eq!(seg.len(), SEGMENT_STRIDE);
        let f = |bytes: &[u8], i: usize| {
            f32::from_le_bytes(bytes[i * 4..i * 4 + 4].try_into().unwrap())
        };
        assert_eq!(
            [f(seg, 0), f(seg, 1), f(seg, 2), f(seg, 3), f(seg, 4)],
            [0.0, 1.0, 1.0, 1.0, 2.0]
        );
        assert_eq!(&seg[20..24], &[1, 2, 3, 4]);
        // dist_start 0, no flags, solid.
        assert_eq!(f(seg, 6), 0.0);
        assert_eq!(&seg[28..32], &[0; 4]);
        assert_eq!(&seg[32..], &u32::MAX.to_le_bytes());
        let pt = &b.chunks[Kind::Point.index()][0];
        assert_eq!(pt.len(), POINT_STRIDE);
        // No stroke: width 0 and the stroke colour equals the fill.
        assert_eq!(
            [f(pt, 0), f(pt, 1), f(pt, 2), f(pt, 3)],
            [7.0, 8.0, 2.5, 0.0]
        );
        assert_eq!(&pt[16..20], &pt[20..24]);
        assert_eq!(&pt[16..20], &[255, 0, 0, 255]);
    }

    #[test]
    fn point_with_stroke_keeps_its_colour_and_width() {
        let m = Mark::Point {
            at: Pt::new(0.0, 0.0),
            radius: 3.0,
            style: PointStyle {
                fill: RED,
                stroke: Some(stroke(1.5, false)),
            },
            hit: None,
        };
        let b = build(&scene(vec![m]), 1.0, BIG);
        let pt = &b.chunks[Kind::Point.index()][0];
        assert_eq!(f32::from_le_bytes(pt[12..16].try_into().unwrap()), 1.5);
        assert_eq!(&pt[20..24], &[1, 2, 3, 4]);
    }

    #[test]
    fn snapped_lines_snap_and_unsnapped_lines_are_unchanged() {
        let f = |b: &Batches, i: usize| {
            let c = &b.chunks[Kind::Segment.index()][0];
            f32::from_le_bytes(c[i * 4..i * 4 + 4].try_into().unwrap())
        };
        let plain = build(&scene(vec![line(false)]), 2.0, BIG);
        assert_eq!(f(&plain, 1), 10.3);
        assert_eq!(f(&plain, 4), 1.0);
        let snapped = build(&scene(vec![line(true)]), 2.0, BIG);
        // dpr 2, width 1 -> 2 device px (even): y = round(20.6) / 2 = 10.5.
        assert_eq!(f(&snapped, 1), 10.5);
        assert_eq!(f(&snapped, 4), 1.0);
    }

    #[test]
    fn runs_larger_than_the_buffer_limit_split_into_extra_draws() {
        // Room for 4 rects per chunk.
        let max = (4 * RECT_STRIDE) as u64;
        let marks = (0..10).map(|i| rect(i as f32)).collect();
        let b = build(&scene(marks), 1.0, max);
        assert_eq!(
            b.draws
                .iter()
                .map(|d| (d.chunk, d.first, d.count))
                .collect::<Vec<_>>(),
            [(0, 0, 4), (1, 0, 4), (2, 0, 2)]
        );
        assert!(b.chunks[0].iter().all(|c| c.len() <= max as usize));
        assert_eq!(b.instances(), 10);
    }

    #[test]
    fn a_partial_chunk_is_continued_by_the_next_run_of_the_same_kind() {
        let max = (3 * RECT_STRIDE) as u64;
        let b = build(
            &scene(vec![rect(0.0), point(1.0), rect(1.0), rect(2.0), rect(3.0)]),
            1.0,
            max,
        );
        assert_eq!(
            b.draws
                .iter()
                .map(|d| (d.kind, d.chunk, d.first, d.count))
                .collect::<Vec<_>>(),
            [
                (Kind::Rect, 0, 0, 1),
                (Kind::Point, 0, 0, 1),
                (Kind::Rect, 0, 1, 2),
                (Kind::Rect, 1, 0, 1),
            ]
        );
    }

    fn zigzag(join: Join, dash: Option<Dash>) -> Mark {
        Mark::Path {
            pts: vec![
                Pt::new(0.0, 0.0),
                Pt::new(10.0, 5.0),
                Pt::new(20.0, 0.0),
                Pt::new(30.0, 5.0),
            ],
            curve: Curve::Linear,
            stroke: Stroke {
                join,
                dash,
                ..stroke(2.0, false)
            },
            hit: None,
        }
    }

    #[test]
    fn a_run_of_paths_is_all_segments_then_all_joins() {
        let b = build(
            &scene(vec![
                zigzag(Join::Round, None),
                line(false),
                zigzag(Join::Miter, None),
                rect(0.0),
                zigzag(Join::Bevel, None),
            ]),
            1.0,
            BIG,
        );
        assert_eq!(
            runs(&b),
            [
                (Kind::Segment, 7), // 3 + 1 + 3
                (Kind::Join, 4),    // 2 + 2
                (Kind::Rect, 1),
                (Kind::Segment, 3),
                (Kind::Join, 2),
            ]
        );
        assert!(b.draws.iter().all(|d| d.dash_batch.is_none()));
    }

    #[test]
    fn dash_patterns_split_draws_every_64_distinct_patterns() {
        let dash = |n: usize| Some(Dash::new(vec![1.0 + n as f32, 2.0], 0.0).unwrap());
        let mut marks: Vec<Mark> = (0..70).map(|n| zigzag(Join::Miter, dash(n))).collect();
        // A solid path joins whichever draw is open.
        marks.insert(3, zigzag(Join::Miter, None));
        let b = build(&scene(marks), 1.0, BIG);
        let segs: Vec<_> = b
            .draws
            .iter()
            .filter(|d| d.kind == Kind::Segment)
            .map(|d| (d.count, d.dash_batch))
            .collect();
        // 64 dashed paths and the solid one, then the other 6.
        assert_eq!(segs, [(65 * 3, Some(0)), (6 * 3, Some(1))]);
        assert_eq!(b.dashes.batches(), 2);
        assert_eq!(b.draws.len(), 4);
    }

    #[test]
    fn lines_honour_dash_from_the_snapped_start() {
        let mut l = line(true);
        if let Mark::Line { stroke, .. } = &mut l {
            stroke.dash = Some(Dash::new(vec![4.0, 2.0], 1.0).unwrap());
        }
        let b = build(&scene(vec![l]), 2.0, BIG);
        let seg = &b.chunks[Kind::Segment.index()][0];
        assert_eq!(&seg[32..], &0u32.to_le_bytes());
        assert_eq!(f32::from_le_bytes(seg[24..28].try_into().unwrap()), 0.0);
        assert_eq!(b.draws[0].dash_batch, Some(0));
    }

    #[test]
    fn empty_scene_has_no_draws() {
        let b = build(&scene(vec![]), 1.0, BIG);
        assert!(b.draws.is_empty());
        assert_eq!(b.instances(), 0);
    }

    #[test]
    fn a_buffer_limit_below_one_instance_still_makes_progress() {
        let b = build(&scene(vec![rect(0.0), rect(1.0)]), 1.0, 1);
        assert_eq!(b.draws.len(), 2);
    }
}
