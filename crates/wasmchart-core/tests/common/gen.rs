//! Shared deterministic generator (X11): mulberry32, seed 42, Box-Muller normals.
//! Identical output to `tests/fixtures/gen.ts`. Included by tests and the bench with
//! `#[path = "./gen.rs"] mod rng;` (`gen` is a reserved word).
#![allow(dead_code)]

use wasmchart_core::scene::{
    Cap, Color, Curve, Fill, HitRef, Join, Mark, PointStyle, Pt, Rect, Scene, Size, Stroke,
};

/// mulberry32 stream with f64 helpers.
pub struct Gen {
    state: u32,
}

impl Gen {
    pub fn new(seed: u32) -> Gen {
        Gen { state: seed }
    }

    pub fn next_u32(&mut self) -> u32 {
        self.state = self.state.wrapping_add(0x6D2B_79F5);
        let a = self.state;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        t ^ (t >> 14)
    }

    /// Uniform in [0, 1).
    pub fn uniform(&mut self) -> f64 {
        self.next_u32() as f64 / 4_294_967_296.0
    }

    /// Standard normal by Box-Muller (cos output only).
    pub fn normal(&mut self) -> f64 {
        let u1 = self.uniform().max(1e-300);
        let u2 = self.uniform();
        (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos()
    }

    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.uniform()
    }

    /// Random walk of `n` values: starts at 0 and adds one `normal()` per value, so the first
    /// value is the first normal (WART-30).
    pub fn walk(&mut self, n: usize) -> Vec<f64> {
        let mut y = 0.0;
        (0..n)
            .map(|_| {
                y += self.normal();
                y
            })
            .collect()
    }
}

fn stroke() -> Stroke {
    Stroke {
        color: Color::rgb(0, 114, 178),
        width: 2.0,
        dash: None,
        join: Join::Round,
        cap: Cap::Round,
        snap: false,
    }
}

pub const SERIES_PATH_BASE: u32 = 0;
pub const SERIES_POINT: u32 = 1000;
pub const SERIES_RECT: u32 = 2000;

/// A scene in `w` x `h` CSS px drawn from `g`: paths (random walks, normal step sigma 5, from a
/// uniform start), then Rects (uniform, w and h uniform in [5, 100]), then Points (radius
/// uniform in [1, 10]). Marks are drawn in that order; every mark has a `hit`.
pub fn mix(
    g: &mut Gen,
    paths: usize,
    verts: usize,
    points: usize,
    rects: usize,
    w: f64,
    h: f64,
) -> Scene {
    let mut scene = Scene::new(
        Size {
            w: w as f32,
            h: h as f32,
        },
        Color::rgb(255, 255, 255),
    );
    for s in 0..paths {
        let (mut x, mut y) = (g.range(0.0, w), g.range(0.0, h));
        let mut pts = Vec::with_capacity(verts);
        for _ in 0..verts {
            pts.push(Pt::new(x as f32, y as f32));
            x += 5.0 * g.normal();
            y += 5.0 * g.normal();
        }
        let hit = Some(HitRef {
            series: SERIES_PATH_BASE + s as u32,
            index: 0,
        });
        scene.push(Mark::Path {
            pts,
            curve: Curve::Linear,
            stroke: stroke(),
            hit,
        });
    }
    for i in 0..rects {
        let (x, y) = (g.range(0.0, w), g.range(0.0, h));
        let (rw, rh) = (g.range(5.0, 100.0), g.range(5.0, 100.0));
        let hit = Some(HitRef {
            series: SERIES_RECT,
            index: i as u32,
        });
        scene.push(Mark::Rect {
            rect: Rect::new(x as f32, y as f32, rw as f32, rh as f32),
            fill: Fill {
                color: Color::rgb(230, 159, 0),
            },
            hit,
        });
    }
    for i in 0..points {
        let at = Pt::new(g.range(0.0, w) as f32, g.range(0.0, h) as f32);
        let radius = g.range(1.0, 10.0) as f32;
        let hit = Some(HitRef {
            series: SERIES_POINT,
            index: i as u32,
        });
        scene.push(Mark::Point {
            at,
            radius,
            style: PointStyle {
                fill: Color::rgb(0, 158, 115),
                stroke: None,
            },
            hit,
        });
    }
    scene
}

/// `n` uniform query points in `w` x `h`.
pub fn queries(g: &mut Gen, n: usize, w: f64, h: f64) -> Vec<Pt> {
    (0..n)
        .map(|_| Pt::new(g.range(0.0, w) as f32, g.range(0.0, h) as f32))
        .collect()
}
