//! Hit-test index: a static packed R-tree (Flatbush algorithm: Hilbert-sorted leaves,
//! node size 16), written in-crate. Coordinates are CSS px, chart space, y down.
//!
//! Two trees are built from a [`Scene`]: one of path vertices and point centres
//! for [`HitIndex::nearest`], one of rects and point discs for [`HitIndex::inside`].

use super::Scene;
use super::geom::Pt;
use super::mark::{HitRef, Mark};

const NODE_SIZE: usize = 16;

/// Result of a hit query. All values are CSS px in chart space.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hit {
    /// The data item that was hit.
    pub hit: HitRef,
    /// `nearest`: the vertex or point centre. `inside`: the rect or point centre.
    pub at: Pt,
    /// `nearest`: Euclidean distance to `at`. `inside`: 0 for rects, the centre distance for points.
    pub dist: f32,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// A path vertex or point centre (nearest tree).
    Vertex,
    /// A rectangle (inside tree); the box is the rect.
    Rect,
    /// A point disc (inside tree).
    Disc(f32),
}

#[derive(Clone, Copy)]
struct Item {
    hit: HitRef,
    order: u32,
    at: Pt,
    kind: Kind,
}

/// Packed Hilbert R-tree over items. `boxes` holds every level, leaves first;
/// `levels[l]` is the `(start, end)` range of level `l` in `boxes`.
struct Tree {
    items: Vec<Item>,
    boxes: Vec<[f32; 4]>,
    levels: Vec<(usize, usize)>,
}

impl Tree {
    fn build(mut entries: Vec<(Item, [f32; 4])>) -> Tree {
        if entries.is_empty() {
            return Tree {
                items: Vec::new(),
                boxes: Vec::new(),
                levels: Vec::new(),
            };
        }
        let mut bounds = [
            f32::INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NEG_INFINITY,
        ];
        for (_, b) in &entries {
            bounds = union(bounds, *b);
        }
        let w = bounds[2] - bounds[0];
        let h = bounds[3] - bounds[1];
        let scale = |v: f32, min: f32, ext: f32| {
            if ext > 0.0 {
                ((65535.0 * (v - min) / ext).floor() as u32).min(65535)
            } else {
                0
            }
        };
        entries.sort_by_cached_key(|(item, b)| {
            let cx = scale((b[0] + b[2]) * 0.5, bounds[0], w);
            let cy = scale((b[1] + b[3]) * 0.5, bounds[1], h);
            (hilbert(cx, cy), item.order, item.hit.index)
        });
        let n = entries.len();
        let mut items = Vec::with_capacity(n);
        let mut boxes = Vec::with_capacity(n + n / NODE_SIZE + 2);
        for (item, b) in entries {
            items.push(item);
            boxes.push(b);
        }
        let mut levels = vec![(0, n)];
        let (mut start, mut end) = (0, n);
        while end - start > 1 {
            let mut i = start;
            while i < end {
                let stop = (i + NODE_SIZE).min(end);
                let b = boxes[i..stop]
                    .iter()
                    .fold(boxes[i], |acc, b| union(acc, *b));
                boxes.push(b);
                i = stop;
            }
            start = end;
            end = boxes.len();
            levels.push((start, end));
        }
        Tree {
            items,
            boxes,
            levels,
        }
    }

    /// Children of node `i` (global box index) at `level` (>= 1), as a range at `level - 1`.
    fn children(&self, level: usize, i: usize) -> (usize, usize) {
        let (lo, _) = self.levels[level - 1];
        let (start, _) = self.levels[level];
        let first = lo + (i - start) * NODE_SIZE;
        (first, (first + NODE_SIZE).min(self.levels[level - 1].1))
    }

    fn nearest(&self, p: Pt, max_d2: f32) -> Option<(f32, usize)> {
        let top = self.levels.len().checked_sub(1)?;
        let mut best: Option<(f32, usize)> = None;
        let mut limit = max_d2;
        self.nearest_visit(
            top,
            self.levels[top].0,
            self.levels[top].1,
            p,
            &mut best,
            &mut limit,
        );
        best
    }

    fn nearest_visit(
        &self,
        level: usize,
        lo: usize,
        hi: usize,
        p: Pt,
        best: &mut Option<(f32, usize)>,
        limit: &mut f32,
    ) {
        if level == 0 {
            for i in lo..hi {
                let it = &self.items[i];
                let (dx, dy) = (it.at.x - p.x, it.at.y - p.y);
                let d2 = dx * dx + dy * dy;
                if d2 <= *limit {
                    let better = match *best {
                        None => true,
                        Some((bd2, bi)) => {
                            let b = &self.items[bi];
                            (d2, it.order, it.hit.index) < (bd2, b.order, b.hit.index)
                        }
                    };
                    if better {
                        *best = Some((d2, i));
                        *limit = d2;
                    }
                }
            }
            return;
        }
        let mut order = [(0.0f32, 0usize); NODE_SIZE];
        let mut count = 0;
        for (i, b) in self.boxes.iter().enumerate().take(hi).skip(lo) {
            let d2 = box_dist2(b, p);
            if d2 <= *limit {
                order[count] = (d2, i);
                count += 1;
            }
        }
        order[..count].sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        for &(d2, i) in &order[..count] {
            if d2 <= *limit {
                let (clo, chi) = self.children(level, i);
                self.nearest_visit(level - 1, clo, chi, p, best, limit);
            }
        }
    }

    /// The matching item with the highest mark order whose box contains `p` and shape accepts it.
    fn topmost(&self, p: Pt) -> Option<(f32, usize)> {
        let top = self.levels.len().checked_sub(1)?;
        let mut best: Option<(f32, usize)> = None;
        self.inside_visit(top, self.levels[top].0, self.levels[top].1, p, &mut best);
        best
    }

    fn inside_visit(
        &self,
        level: usize,
        lo: usize,
        hi: usize,
        p: Pt,
        best: &mut Option<(f32, usize)>,
    ) {
        for i in lo..hi {
            let b = &self.boxes[i];
            if !(p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3]) {
                continue;
            }
            if level == 0 {
                let it = &self.items[i];
                let d = match it.kind {
                    Kind::Rect => Some(0.0),
                    Kind::Disc(r) => {
                        let (dx, dy) = (it.at.x - p.x, it.at.y - p.y);
                        let d2 = dx * dx + dy * dy;
                        (d2 <= r * r).then(|| d2.sqrt())
                    }
                    Kind::Vertex => None,
                };
                if let Some(d) = d
                    && best.is_none_or(|(_, bi)| it.order > self.items[bi].order)
                {
                    *best = Some((d, i));
                }
            } else {
                let (clo, chi) = self.children(level, i);
                self.inside_visit(level - 1, clo, chi, p, best);
            }
        }
    }
}

fn union(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    [
        a[0].min(b[0]),
        a[1].min(b[1]),
        a[2].max(b[2]),
        a[3].max(b[3]),
    ]
}

fn box_dist2(b: &[f32; 4], p: Pt) -> f32 {
    let dx = (b[0] - p.x).max(0.0).max(p.x - b[2]);
    let dy = (b[1] - p.y).max(0.0).max(p.y - b[3]);
    dx * dx + dy * dy
}

/// Hilbert curve index of a point on a 65536 x 65536 grid (as in Flatbush).
fn hilbert(x: u32, y: u32) -> u32 {
    let mut a = x ^ y;
    let mut b = 0xFFFF ^ a;
    let mut c = 0xFFFF ^ (x | y);
    let mut d = x & (y ^ 0xFFFF);

    let mut aa = a | (b >> 1);
    let mut bb = (a >> 1) ^ a;
    let mut cc = ((c >> 1) ^ (b & (d >> 1))) ^ c;
    let mut dd = ((a & (c >> 1)) ^ (d >> 1)) ^ d;
    (a, b, c, d) = (aa, bb, cc, dd);

    aa = (a & (a >> 2)) ^ (b & (b >> 2));
    bb = (a & (b >> 2)) ^ (b & ((a ^ b) >> 2));
    cc ^= (a & (c >> 2)) ^ (b & (d >> 2));
    dd ^= (b & (c >> 2)) ^ ((a ^ b) & (d >> 2));
    (a, b, c, d) = (aa, bb, cc, dd);

    aa = (a & (a >> 4)) ^ (b & (b >> 4));
    bb = (a & (b >> 4)) ^ (b & ((a ^ b) >> 4));
    cc ^= (a & (c >> 4)) ^ (b & (d >> 4));
    dd ^= (b & (c >> 4)) ^ ((a ^ b) & (d >> 4));
    (a, b, c, d) = (aa, bb, cc, dd);

    cc ^= (a & (c >> 8)) ^ (b & (d >> 8));
    dd ^= (b & (c >> 8)) ^ ((a ^ b) & (d >> 8));
    a = cc ^ (cc >> 1);
    b = dd ^ (dd >> 1);

    let mut i0 = x ^ y;
    let mut i1 = b | (0xFFFF ^ (i0 | a));
    let spread = |mut v: u32| {
        v = (v | (v << 8)) & 0x00FF_00FF;
        v = (v | (v << 4)) & 0x0F0F_0F0F;
        v = (v | (v << 2)) & 0x3333_3333;
        (v | (v << 1)) & 0x5555_5555
    };
    i0 = spread(i0);
    i1 = spread(i1);
    (i1 << 1) | i0
}

/// Static spatial index over the hit-testable marks of a [`Scene`] (those with `hit: Some`).
///
/// Path vertices and Point centres answer [`nearest`](HitIndex::nearest); Rects and Point
/// discs answer [`inside`](HitIndex::inside). Marks with non-finite geometry are skipped
/// (for a Path, only the offending vertex). Line and Text marks are never indexed.
pub struct HitIndex {
    nearest: Tree,
    inside: Tree,
}

impl HitIndex {
    /// Builds the index from a scene. Mark order is the position in `scene.marks`.
    pub fn build(scene: &Scene) -> HitIndex {
        let mut near = Vec::new();
        let mut inside = Vec::new();
        for (order, mark) in scene.marks.iter().enumerate() {
            let order = order as u32;
            match mark {
                Mark::Path {
                    pts, hit: Some(h), ..
                } => {
                    for (i, p) in pts.iter().enumerate().filter(|(_, p)| p.is_finite()) {
                        let hit = HitRef {
                            series: h.series,
                            index: h.index.wrapping_add(i as u32),
                        };
                        near.push((
                            Item {
                                hit,
                                order,
                                at: *p,
                                kind: Kind::Vertex,
                            },
                            [p.x, p.y, p.x, p.y],
                        ));
                    }
                }
                Mark::Rect {
                    rect, hit: Some(h), ..
                } if rect.is_finite() => {
                    let (x0, y0, x1, y1) = rect.bounds();
                    let at = Pt::new((x0 + x1) * 0.5, (y0 + y1) * 0.5);
                    inside.push((
                        Item {
                            hit: *h,
                            order,
                            at,
                            kind: Kind::Rect,
                        },
                        [x0, y0, x1, y1],
                    ));
                }
                Mark::Point {
                    at,
                    radius,
                    hit: Some(h),
                    ..
                } if at.is_finite() && radius.is_finite() => {
                    near.push((
                        Item {
                            hit: *h,
                            order,
                            at: *at,
                            kind: Kind::Vertex,
                        },
                        [at.x, at.y, at.x, at.y],
                    ));
                    if *radius >= 0.0 {
                        // Pad the box a hair so rounding in `at - r` never rejects a disc hit.
                        let pad = *radius + (at.x.abs().max(at.y.abs()) + *radius) * 1e-6;
                        let b = [at.x - pad, at.y - pad, at.x + pad, at.y + pad];
                        inside.push((
                            Item {
                                hit: *h,
                                order,
                                at: *at,
                                kind: Kind::Disc(*radius),
                            },
                            b,
                        ));
                    }
                }
                _ => {}
            }
        }
        HitIndex {
            nearest: Tree::build(near),
            inside: Tree::build(inside),
        }
    }

    /// The closest path vertex or Point centre within `max_dist` CSS px (inclusive) of `p`.
    /// Ties go to the lower mark order, then the lower index. Rects never compete.
    /// A NaN or negative `max_dist`, or a NaN `p`, gives `None`.
    pub fn nearest(&self, p: Pt, max_dist: f32) -> Option<Hit> {
        if max_dist.is_nan() || max_dist < 0.0 || p.x.is_nan() || p.y.is_nan() {
            return None;
        }
        let (d2, i) = self.nearest.nearest(p, max_dist * max_dist)?;
        let it = &self.nearest.items[i];
        Some(Hit {
            hit: it.hit,
            at: it.at,
            dist: d2.sqrt(),
        })
    }

    /// The topmost (last drawn) Rect or Point disc containing `p`; rect edges and the disc
    /// radius are inclusive. A Point counts when `|p - at| <= radius`.
    pub fn inside(&self, p: Pt) -> Option<Hit> {
        let (dist, i) = self.inside.topmost(p)?;
        let it = &self.inside.items[i];
        Some(Hit {
            hit: it.hit,
            at: it.at,
            dist,
        })
    }
}
