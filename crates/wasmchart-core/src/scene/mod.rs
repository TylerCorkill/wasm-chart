//! Scene and mark types consumed by renderers.
//!
//! The scene is the contract between the core and every renderer and the DOM label
//! layer. Coordinates are CSS px (`f32`), origin top-left of the chart, y down;
//! renderers apply the device pixel ratio.

mod geom;
mod index;
mod mark;
mod snap;

use serde::{Deserialize, Serialize};

pub use geom::{Color, Pt, Rect, Size};
pub use index::{Hit, HitIndex};
pub use mark::{
    Anchor, Cap, Curve, Dash, Fill, Font, HAlign, HitRef, Join, MITER_LIMIT, Mark, PointStyle,
    Stroke, TextRole, VAlign, flatten,
};
pub use snap::snap_line;

/// A complete drawing: size in CSS px, background colour and marks in draw order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    /// Chart size in CSS px.
    pub size: Size,
    /// Background colour.
    pub background: Color,
    /// Marks in draw order (first drawn first).
    pub marks: Vec<Mark>,
}

impl Scene {
    /// An empty scene of the given size (CSS px) and background.
    pub fn new(size: Size, background: Color) -> Scene {
        Scene {
            size,
            background,
            marks: Vec::new(),
        }
    }

    /// Appends a mark. Marks with non-finite coordinates are a bug of the producer
    /// (checked with `debug_assert!`); renderers and the index skip them anyway.
    pub fn push(&mut self, mark: Mark) {
        debug_assert!(
            mark.is_finite(),
            "non-finite mark pushed to Scene: {mark:?}"
        );
        self.marks.push(mark);
    }

    /// Serialises to the camelCase JSON form used by fixtures and the label layer.
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("scene types always serialise")
    }

    /// Parses the JSON form. Accepts anything serde accepts; non-finite marks are not rejected.
    pub fn from_json(json: &str) -> Result<Scene, serde_json::Error> {
        serde_json::from_str(json)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stroke() -> Stroke {
        Stroke {
            color: Color {
                r: 1,
                g: 2,
                b: 3,
                a: 200,
            },
            width: 2.5,
            dash: Some(Dash::new(vec![4.0, 2.0], 1.0).unwrap()),
            join: Join::Round,
            cap: Cap::Square,
            snap: false,
        }
    }

    fn all_marks() -> Vec<Mark> {
        let hit = Some(HitRef {
            series: 1,
            index: 7,
        });
        vec![
            Mark::Rect {
                rect: Rect::new(1.0, 2.0, 3.0, 4.0),
                fill: Fill {
                    color: Color::rgb(9, 8, 7),
                },
                hit,
            },
            Mark::Path {
                pts: vec![Pt::new(0.0, 0.0), Pt::new(5.5, 6.25)],
                curve: Curve::Linear,
                stroke: stroke(),
                hit: None,
            },
            Mark::Line {
                a: Pt::new(0.0, 1.0),
                b: Pt::new(2.0, 1.0),
                stroke: stroke(),
            },
            Mark::Point {
                at: Pt::new(3.0, 3.0),
                radius: 4.0,
                style: PointStyle {
                    fill: Color::rgb(1, 1, 1),
                    stroke: Some(stroke()),
                },
                hit,
            },
            Mark::Point {
                at: Pt::new(3.0, 3.0),
                radius: 4.0,
                style: PointStyle {
                    fill: Color::rgb(1, 1, 1),
                    stroke: None,
                },
                hit: None,
            },
            Mark::Text {
                at: Pt::new(10.0, 10.0),
                text: "a<&>b".to_string(),
                font: Font {
                    family: "sans-serif".to_string(),
                    size: 12.0,
                    weight: 400,
                    italic: true,
                },
                anchor: Anchor {
                    h: HAlign::End,
                    v: VAlign::Middle,
                },
                color: Color::rgb(0, 0, 0),
                rotate_deg: -90.0,
                role: TextRole::TickLabel,
            },
        ]
    }

    #[test]
    fn json_round_trip_every_mark_kind() {
        let mut scene = Scene::new(Size { w: 100.0, h: 50.0 }, Color::rgb(255, 255, 255));
        for m in all_marks() {
            scene.push(m);
        }
        let back = Scene::from_json(&scene.to_json()).unwrap();
        assert_eq!(back, scene);
    }

    #[test]
    fn json_keys_are_camel_case() {
        let mut scene = Scene::new(Size { w: 1.0, h: 1.0 }, Color::rgb(0, 0, 0));
        for m in all_marks() {
            scene.push(m);
        }
        let json = scene.to_json();
        assert!(json.contains("\"rotateDeg\":-90.0"));
        assert!(json.contains("\"role\":\"tickLabel\""));
        assert!(json.contains("\"kind\":\"rect\""));
        assert!(json.contains("\"join\":\"round\""));
        assert!(json.contains("\"hit\":null"));
    }

    #[test]
    fn optional_fields_may_be_absent() {
        let json = r#"{"size":{"w":1,"h":1},"background":{"r":0,"g":0,"b":0,"a":255},
            "marks":[{"kind":"rect","rect":{"x":0,"y":0,"w":1,"h":1},
            "fill":{"color":{"r":0,"g":0,"b":0,"a":255}}}]}"#;
        let scene = Scene::from_json(json).unwrap();
        assert!(matches!(scene.marks[0], Mark::Rect { hit: None, .. }));
    }

    #[test]
    fn dash_validation() {
        assert!(Dash::new(vec![4.0, 2.0], 0.0).is_ok());
        assert!(Dash::new(vec![4.0, 2.0, 1.0, 1.0], 3.0).is_ok());
        for bad in [
            vec![4.0],
            vec![1.0, 2.0, 3.0],
            vec![1.0; 5],
            vec![],
            vec![0.0, 1.0],
            vec![1.0, -1.0],
        ] {
            assert!(Dash::new(bad.clone(), 0.0).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn rect_new_normalises() {
        assert_eq!(
            Rect::new(10.0, 10.0, -4.0, -6.0),
            Rect {
                x: 6.0,
                y: 4.0,
                w: 4.0,
                h: 6.0
            }
        );
        assert_eq!(
            Rect::new(1.0, 2.0, 3.0, 4.0),
            Rect {
                x: 1.0,
                y: 2.0,
                w: 3.0,
                h: 4.0
            }
        );
    }

    #[test]
    fn flatten_linear_is_identity() {
        let pts = [Pt::new(0.0, 0.0), Pt::new(1.0, 1.0)];
        let out = flatten(&pts, Curve::Linear);
        assert!(matches!(out, std::borrow::Cow::Borrowed(_)));
        assert_eq!(&*out, &pts);
    }
}
