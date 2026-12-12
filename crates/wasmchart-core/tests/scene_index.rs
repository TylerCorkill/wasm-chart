//! Hit index behaviour, fixtures and a brute-force cross-check.

#[path = "common/gen.rs"]
mod rng;

use wasmchart_core::scene::{
    Cap, Color, Curve, Fill, HitIndex, HitRef, Join, Mark, PointStyle, Pt, Rect, Scene, Size,
    Stroke,
};

fn scene() -> Scene {
    Scene::new(Size { w: 100.0, h: 100.0 }, Color::rgb(255, 255, 255))
}

fn stroke() -> Stroke {
    Stroke {
        color: Color::rgb(0, 0, 0),
        width: 1.0,
        dash: None,
        join: Join::Miter,
        cap: Cap::Butt,
        snap: false,
    }
}

fn hr(series: u32, index: u32) -> Option<HitRef> {
    Some(HitRef { series, index })
}

fn rect(x: f32, y: f32, w: f32, h: f32, hit: Option<HitRef>) -> Mark {
    Mark::Rect {
        rect: Rect { x, y, w, h },
        fill: Fill {
            color: Color::rgb(0, 0, 0),
        },
        hit,
    }
}

fn point(x: f32, y: f32, radius: f32, hit: Option<HitRef>) -> Mark {
    Mark::Point {
        at: Pt::new(x, y),
        radius,
        style: PointStyle {
            fill: Color::rgb(0, 0, 0),
            stroke: None,
        },
        hit,
    }
}

fn path(pts: &[(f32, f32)], hit: Option<HitRef>) -> Mark {
    Mark::Path {
        pts: pts.iter().map(|&(x, y)| Pt::new(x, y)).collect(),
        curve: Curve::Linear,
        stroke: stroke(),
        hit,
    }
}

#[test]
fn empty_scene() {
    let idx = HitIndex::build(&scene());
    assert!(idx.nearest(Pt::new(1.0, 1.0), 100.0).is_none());
    assert!(idx.inside(Pt::new(1.0, 1.0)).is_none());
}

#[test]
fn unhit_marks_are_not_indexed() {
    let mut s = scene();
    s.push(path(&[(0.0, 0.0), (1.0, 1.0)], None));
    s.push(rect(0.0, 0.0, 10.0, 10.0, None));
    s.push(point(5.0, 5.0, 2.0, None));
    let idx = HitIndex::build(&s);
    assert!(idx.nearest(Pt::new(0.0, 0.0), 50.0).is_none());
    assert!(idx.inside(Pt::new(5.0, 5.0)).is_none());
}

#[test]
fn nearest_path_vertices_use_base_index() {
    let mut s = scene();
    s.push(path(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)], hr(3, 100)));
    let idx = HitIndex::build(&s);
    let hit = idx.nearest(Pt::new(11.0, 3.0), 10.0).unwrap();
    assert_eq!(
        hit.hit,
        HitRef {
            series: 3,
            index: 101
        }
    );
    assert_eq!(hit.at, Pt::new(10.0, 0.0));
    assert!((hit.dist - 10.0f32.sqrt()).abs() < 1e-6);
}

#[test]
fn nearest_inclusive_and_invalid_args() {
    let mut s = scene();
    s.push(point(10.0, 0.0, 1.0, hr(0, 0)));
    let idx = HitIndex::build(&s);
    let o = Pt::new(0.0, 0.0);
    assert!(idx.nearest(o, 10.0).is_some());
    assert!(idx.nearest(o, 9.99).is_none());
    assert!(idx.nearest(o, -1.0).is_none());
    assert!(idx.nearest(o, f32::NAN).is_none());
    assert!(idx.nearest(Pt::new(f32::NAN, 0.0), 10.0).is_none());
}

#[test]
fn nearest_ties_go_to_lower_mark_order_then_lower_index() {
    let mut s = scene();
    s.push(point(10.0, 0.0, 1.0, hr(1, 0))); // order 0
    s.push(point(-10.0, 0.0, 1.0, hr(2, 0))); // order 1, equal distance
    let idx = HitIndex::build(&s);
    assert_eq!(idx.nearest(Pt::new(0.0, 0.0), 20.0).unwrap().hit.series, 1);

    let mut s = scene();
    s.push(path(&[(10.0, 0.0), (-10.0, 0.0)], hr(5, 7)));
    let idx = HitIndex::build(&s);
    assert_eq!(idx.nearest(Pt::new(0.0, 0.0), 20.0).unwrap().hit.index, 7);
}

#[test]
fn rects_never_compete_in_nearest() {
    let mut s = scene();
    s.push(rect(0.0, 0.0, 50.0, 50.0, hr(0, 0)));
    let idx = HitIndex::build(&s);
    assert!(idx.nearest(Pt::new(25.0, 25.0), 100.0).is_none());
}

#[test]
fn inside_rect_edges_inclusive_and_negative_extents() {
    let mut s = scene();
    s.marks.push(rect(10.0, 10.0, 10.0, 10.0, hr(0, 0)));
    s.marks.push(rect(60.0, 60.0, -10.0, -10.0, hr(0, 1))); // JSON can bypass Rect::new
    let idx = HitIndex::build(&s);
    for p in [(10.0, 10.0), (20.0, 20.0), (10.0, 20.0), (15.0, 15.0)] {
        assert_eq!(idx.inside(Pt::new(p.0, p.1)).unwrap().hit.index, 0, "{p:?}");
    }
    assert!(idx.inside(Pt::new(20.01, 15.0)).is_none());
    assert_eq!(idx.inside(Pt::new(50.0, 60.0)).unwrap().hit.index, 1);
    let h = idx.inside(Pt::new(55.0, 55.0)).unwrap();
    assert_eq!((h.at, h.dist), (Pt::new(55.0, 55.0), 0.0));
}

#[test]
fn inside_topmost_wins_regardless_of_type() {
    let mut s = scene();
    s.push(rect(0.0, 0.0, 50.0, 50.0, hr(0, 0)));
    s.push(point(25.0, 25.0, 5.0, hr(1, 0)));
    s.push(rect(20.0, 20.0, 10.0, 10.0, hr(2, 0)));
    let idx = HitIndex::build(&s);
    assert_eq!(idx.inside(Pt::new(25.0, 25.0)).unwrap().hit.series, 2);
    assert_eq!(idx.inside(Pt::new(25.0, 21.0)).unwrap().hit.series, 2);
    assert_eq!(idx.inside(Pt::new(25.0, 10.0)).unwrap().hit.series, 0);
}

#[test]
fn point_inside_and_outside_its_radius() {
    let mut s = scene();
    s.push(point(50.0, 50.0, 5.0, hr(9, 4)));
    let idx = HitIndex::build(&s);
    let h = idx.inside(Pt::new(53.0, 54.0)).unwrap(); // distance 5, inclusive
    assert_eq!(
        (h.hit, h.at, h.dist),
        (
            HitRef {
                series: 9,
                index: 4
            },
            Pt::new(50.0, 50.0),
            5.0
        )
    );
    assert!(idx.inside(Pt::new(54.0, 54.0)).is_none()); // corner of the bounding box, outside the disc
    assert!(idx.inside(Pt::new(56.0, 50.0)).is_none());
}

#[test]
fn degenerate_radius_and_non_finite_input() {
    let mut s = scene();
    s.marks.push(point(10.0, 10.0, -3.0, hr(0, 0))); // indexed for nearest only
    s.marks.push(point(f32::NAN, 5.0, 2.0, hr(0, 1)));
    s.marks.push(point(5.0, 5.0, f32::INFINITY, hr(0, 2)));
    s.marks.push(rect(0.0, 0.0, f32::NAN, 5.0, hr(0, 3)));
    s.marks.push(path(
        &[(30.0, 30.0), (f32::NAN, 1.0), (32.0, 30.0)],
        hr(1, 10),
    ));
    let idx = HitIndex::build(&s);
    assert_eq!(idx.nearest(Pt::new(10.0, 10.0), 1.0).unwrap().hit.index, 0);
    assert!(idx.inside(Pt::new(10.0, 10.0)).is_none());
    assert!(idx.nearest(Pt::new(5.0, 5.0), 2.0).is_none());
    // Skipping the NaN vertex keeps later indices at base + i.
    assert_eq!(idx.nearest(Pt::new(32.0, 30.0), 1.0).unwrap().hit.index, 12);
}

fn read_fixture(name: &str) -> String {
    let path = format!("{}/../../tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

#[test]
fn fixtures_parse_and_round_trip() {
    for name in ["empty-axes.scene.json", "all-marks.scene.json"] {
        let scene = Scene::from_json(&read_fixture(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(Scene::from_json(&scene.to_json()).unwrap(), scene, "{name}");
    }
    let empty = Scene::from_json(&read_fixture("empty-axes.scene.json")).unwrap();
    assert_eq!(empty.size, Size { w: 640.0, h: 400.0 });
    assert!(
        empty
            .marks
            .iter()
            .all(|m| matches!(m, Mark::Line { .. } | Mark::Text { .. }))
    );
    let all = Scene::from_json(&read_fixture("all-marks.scene.json")).unwrap();
    for kind in ["Rect", "Path", "Line", "Point", "Text"] {
        assert!(
            all.marks.iter().any(|m| format!("{m:?}").starts_with(kind)),
            "missing {kind}"
        );
    }
}

#[test]
fn brute_force_cross_check() {
    let (w, h) = (2000.0, 1000.0);
    let mut g = rng::Gen::new(42);
    let scene = rng::mix(&mut g, 100, 40, 3000, 3000, w, h);
    let qs = rng::queries(&mut g, 1000, w, h);
    let idx = HitIndex::build(&scene);
    let max_dist = 20.0f32;
    let max2 = max_dist * max_dist;
    let (mut near_hits, mut inside_hits) = (0, 0);

    for q in &qs {
        // Reference nearest: min by (d2, order, index) over vertices and point centres.
        let mut best: Option<(f32, usize, HitRef, Pt)> = None;
        let mut consider = |at: Pt, order: usize, hit: HitRef| {
            let (dx, dy) = (at.x - q.x, at.y - q.y);
            let d2 = dx * dx + dy * dy;
            if d2 <= max2
                && best.is_none_or(|(bd, bo, bh, _)| (d2, order, hit.index) < (bd, bo, bh.index))
            {
                best = Some((d2, order, hit, at));
            }
        };
        for (order, m) in scene.marks.iter().enumerate() {
            match m {
                Mark::Path {
                    pts, hit: Some(h), ..
                } => {
                    for (i, p) in pts.iter().enumerate() {
                        consider(
                            *p,
                            order,
                            HitRef {
                                series: h.series,
                                index: h.index + i as u32,
                            },
                        );
                    }
                }
                Mark::Point {
                    at, hit: Some(h), ..
                } => consider(*at, order, *h),
                _ => {}
            }
        }
        let got = idx.nearest(*q, max_dist);
        assert_eq!(
            got.map(|h| (h.hit, h.at)),
            best.map(|b| (b.2, b.3)),
            "nearest at {q:?}"
        );
        if let (Some(g), Some(b)) = (got, best) {
            assert_eq!(g.dist, b.0.sqrt());
            near_hits += 1;
        }

        // Reference inside: last drawn mark containing q.
        let mut want = None;
        for m in scene.marks.iter().rev() {
            match m {
                Mark::Rect {
                    rect, hit: Some(h), ..
                } => {
                    let (x0, y0, x1, y1) = rect.bounds();
                    if q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1 {
                        want = Some(*h);
                    }
                }
                Mark::Point {
                    at,
                    radius,
                    hit: Some(h),
                    ..
                } => {
                    let (dx, dy) = (at.x - q.x, at.y - q.y);
                    if dx * dx + dy * dy <= radius * radius {
                        want = Some(*h);
                    }
                }
                _ => {}
            }
            if want.is_some() {
                break;
            }
        }
        assert_eq!(idx.inside(*q).map(|h| h.hit), want, "inside at {q:?}");
        inside_hits += want.is_some() as usize;
    }
    // The mix is dense enough that both queries exercise real hits.
    assert!(
        near_hits > 100 && inside_hits > 100,
        "{near_hits} {inside_hits}"
    );
}
