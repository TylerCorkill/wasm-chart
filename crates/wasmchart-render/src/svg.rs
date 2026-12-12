//! SVG output: the reference every raster backend is compared against. Byte-stable.

use std::fmt::Write;

use wasmchart_core::scene::{
    Cap, Color, HAlign, Join, Mark, Pt, Scene, Stroke, TextRole, VAlign, flatten, snap_line,
};

/// Options for [`render_svg`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SvgOptions {
    /// `false` omits Text marks (used by conformance).
    pub text: bool,
}

impl Default for SvgOptions {
    fn default() -> Self {
        SvgOptions { text: true }
    }
}

/// Rounds to `places` decimals (as a power of ten) and trims trailing zeros; `-0` is `0`.
fn fmt_scaled(x: f64, scale: f64) -> String {
    let v = (x * scale).round() / scale;
    let v = if v == 0.0 { 0.0 } else { v };
    format!("{v}")
}

fn num(x: f32) -> String {
    fmt_scaled(f64::from(x), 100.0)
}

fn hex(c: Color) -> String {
    format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b)
}

/// ` {attr}="a/255"` when the colour is translucent, else empty.
fn opacity(attr: &str, c: Color) -> String {
    if c.a < 255 {
        format!(
            r#" {attr}="{}""#,
            fmt_scaled(f64::from(c.a) / 255.0, 1000.0)
        )
    } else {
        String::new()
    }
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

fn stroke_finite(s: &Stroke) -> bool {
    s.width.is_finite()
        && s.dash
            .as_ref()
            .is_none_or(|d| d.offset.is_finite() && d.pattern.iter().all(|v| v.is_finite()))
}

/// ` stroke-dasharray="…" [stroke-dashoffset="…"]`, or empty without a dash.
fn dash_attrs(s: &Stroke) -> String {
    let Some(d) = &s.dash else {
        return String::new();
    };
    let pattern: Vec<String> = d.pattern.iter().map(|v| num(*v)).collect();
    let mut out = format!(r#" stroke-dasharray="{}""#, pattern.join(" "));
    if num(d.offset) != "0" {
        let _ = write!(out, r#" stroke-dashoffset="{}""#, num(d.offset));
    }
    out
}

fn join_name(j: Join) -> &'static str {
    match j {
        Join::Miter => "miter",
        Join::Round => "round",
        Join::Bevel => "bevel",
    }
}

fn cap_name(c: Cap) -> &'static str {
    match c {
        Cap::Butt => "butt",
        Cap::Round => "round",
        Cap::Square => "square",
    }
}

fn role_name(r: TextRole) -> &'static str {
    match r {
        TextRole::Title => "title",
        TextRole::AxisTitle => "axis-title",
        TextRole::TickLabel => "tick-label",
        TextRole::Legend => "legend",
        TextRole::Other => "other",
    }
}

fn mark_svg(mark: &Mark, opts: &SvgOptions) -> Option<String> {
    match mark {
        Mark::Rect { rect, fill, .. } => {
            if !rect.is_finite() {
                return None;
            }
            Some(format!(
                r#"<rect x="{}" y="{}" width="{}" height="{}" fill="{}"{}/>"#,
                num(rect.x),
                num(rect.y),
                num(rect.w),
                num(rect.h),
                hex(fill.color),
                opacity("fill-opacity", fill.color)
            ))
        }
        Mark::Path {
            pts, curve, stroke, ..
        } => {
            if pts.len() < 2 || !pts.iter().all(|p| p.is_finite()) || !stroke_finite(stroke) {
                return None;
            }
            let flat = flatten(pts, *curve);
            let mut d = String::new();
            for (i, p) in flat.iter().enumerate() {
                let _ = write!(
                    d,
                    "{}{} {}",
                    if i == 0 { 'M' } else { 'L' },
                    num(p.x),
                    num(p.y)
                );
            }
            Some(format!(
                r#"<path d="{d}" fill="none" stroke="{}" stroke-width="{}" stroke-linejoin="{}" stroke-linecap="{}" stroke-miterlimit="4"{}{}/>"#,
                hex(stroke.color),
                num(stroke.width),
                join_name(stroke.join),
                cap_name(stroke.cap),
                dash_attrs(stroke),
                opacity("stroke-opacity", stroke.color)
            ))
        }
        Mark::Line { a, b, stroke } => {
            if !a.is_finite() || !b.is_finite() || !stroke_finite(stroke) {
                return None;
            }
            let (a, b, width) = if stroke.snap {
                snap_line(*a, *b, stroke.width, 1.0)
            } else {
                (*a, *b, stroke.width)
            };
            Some(format!(
                r#"<line x1="{}" y1="{}" x2="{}" y2="{}" stroke="{}" stroke-width="{}" stroke-linecap="{}"{}{}/>"#,
                num(a.x),
                num(a.y),
                num(b.x),
                num(b.y),
                hex(stroke.color),
                num(width),
                cap_name(stroke.cap),
                dash_attrs(stroke),
                opacity("stroke-opacity", stroke.color)
            ))
        }
        Mark::Point {
            at, radius, style, ..
        } => {
            if !at.is_finite() || !radius.is_finite() || *radius <= 0.0 {
                return None;
            }
            if style.stroke.as_ref().is_some_and(|s| !s.width.is_finite()) {
                return None;
            }
            let stroke = style.stroke.as_ref().map_or_else(String::new, |s| {
                format!(
                    r#" stroke="{}" stroke-width="{}"{}"#,
                    hex(s.color),
                    num(s.width),
                    opacity("stroke-opacity", s.color)
                )
            });
            Some(format!(
                r#"<circle cx="{}" cy="{}" r="{}" fill="{}"{}{stroke}/>"#,
                num(at.x),
                num(at.y),
                num(*radius),
                hex(style.fill),
                opacity("fill-opacity", style.fill)
            ))
        }
        Mark::Text {
            at,
            text,
            font,
            anchor,
            color,
            rotate_deg,
            role,
        } => {
            if !opts.text || !at.is_finite() || !rotate_deg.is_finite() || !font.size.is_finite() {
                return None;
            }
            let anchor_h = match anchor.h {
                HAlign::Start => "start",
                HAlign::Middle => "middle",
                HAlign::End => "end",
            };
            let baseline = match anchor.v {
                VAlign::Top => "text-before-edge",
                VAlign::Middle => "central",
                VAlign::Bottom => "text-after-edge",
            };
            let Pt { x, y } = *at;
            let transform = if *rotate_deg == 0.0 {
                String::new()
            } else {
                format!(
                    r#" transform="rotate({} {} {})""#,
                    num(*rotate_deg),
                    num(x),
                    num(y)
                )
            };
            let italic = if font.italic {
                r#" font-style="italic""#
            } else {
                ""
            };
            Some(format!(
                r#"<text x="{}" y="{}" font-family="{}" font-size="{}" font-weight="{}"{italic} fill="{}"{} text-anchor="{anchor_h}" dominant-baseline="{baseline}"{transform} class="wc-label wc-label--{}">{}</text>"#,
                num(x),
                num(y),
                escape(&font.family),
                num(font.size),
                font.weight,
                hex(*color),
                opacity("fill-opacity", *color),
                role_name(*role),
                escape(text)
            ))
        }
    }
}

/// Renders `scene` as an SVG document: root, background rect, one element per mark, `\n`
/// line endings, trailing newline. Same scene gives identical bytes on every platform.
pub fn render_svg(scene: &Scene, opts: &SvgOptions) -> String {
    let (w, h) = (num(scene.size.w), num(scene.size.h));
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\n"
    );
    let _ = writeln!(
        out,
        r#"<rect width="100%" height="100%" fill="{}"{}/>"#,
        hex(scene.background),
        opacity("fill-opacity", scene.background)
    );
    for mark in &scene.marks {
        if let Some(el) = mark_svg(mark, opts) {
            out.push_str(&el);
            out.push('\n');
        }
    }
    out.push_str("</svg>\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmchart_core::scene::{Anchor, Curve, Dash, Fill, Font, PointStyle, Rect, Size};

    const WHITE: Color = Color {
        r: 255,
        g: 255,
        b: 255,
        a: 255,
    };
    const RED: Color = Color {
        r: 255,
        g: 0,
        b: 0,
        a: 255,
    };

    fn scene() -> Scene {
        Scene::new(Size { w: 640.0, h: 400.0 }, WHITE)
    }

    fn stroke(width: f32) -> Stroke {
        Stroke {
            color: RED,
            width,
            dash: None,
            join: Join::Miter,
            cap: Cap::Butt,
            snap: false,
        }
    }

    fn text_mark(text: &str, family: &str) -> Mark {
        Mark::Text {
            at: Pt::new(5.0, 6.0),
            text: text.to_string(),
            font: Font {
                family: family.to_string(),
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

    #[test]
    #[allow(clippy::approx_constant)] // 3.14159 is the spec's example value, not PI
    fn number_formatting() {
        assert_eq!(num(3.14159), "3.14");
        assert_eq!(num(-0.001), "0");
        assert_eq!(num(12.5), "12.5");
        assert_eq!(num(100.0), "100");
        assert_eq!(num(-0.0), "0");
        assert_eq!(num(1.005), "1");
    }

    #[test]
    fn opacity_formatting() {
        let c = Color {
            r: 0,
            g: 0,
            b: 0,
            a: 128,
        };
        assert_eq!(opacity("fill-opacity", c), r#" fill-opacity="0.502""#);
        assert_eq!(opacity("fill-opacity", RED), "");
    }

    #[test]
    fn empty_scene_is_exact() {
        assert_eq!(
            render_svg(&scene(), &SvgOptions::default()),
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"640\" height=\"400\" viewBox=\"0 0 640 400\">\n\
             <rect width=\"100%\" height=\"100%\" fill=\"#ffffff\"/>\n\
             </svg>\n"
        );
    }

    #[test]
    fn point_is_one_circle_with_its_radius() {
        let mut s = scene();
        s.push(Mark::Point {
            at: Pt::new(10.0, 20.0),
            radius: 4.5,
            style: PointStyle {
                fill: RED,
                stroke: None,
            },
            hit: None,
        });
        let svg = render_svg(&s, &SvgOptions::default());
        assert_eq!(svg.matches("<circle").count(), 1);
        assert_eq!(svg.matches("<path").count(), 0);
        assert!(svg.contains(r##"<circle cx="10" cy="20" r="4.5" fill="#ff0000"/>"##));
    }

    #[test]
    fn escaping() {
        assert_eq!(
            escape(r#"a & b < c > "d" 'e'"#),
            "a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;"
        );
        let mut s = scene();
        s.push(text_mark("<&>", r#"A "B""#));
        let svg = render_svg(&s, &SvgOptions::default());
        assert!(svg.contains(r#"font-family="A &quot;B&quot;""#));
        assert!(svg.contains(">&lt;&amp;&gt;</text>"));
    }

    #[test]
    fn text_false_omits_text() {
        let mut s = scene();
        s.push(text_mark("hi", "sans"));
        let svg = render_svg(&s, &SvgOptions { text: false });
        assert!(!svg.contains("<text"));
        assert!(render_svg(&s, &SvgOptions::default()).contains("<text"));
    }

    #[test]
    fn degenerate_marks_are_omitted() {
        let mut s = scene();
        s.marks.push(Mark::Path {
            pts: vec![Pt::new(0.0, 0.0)],
            curve: Curve::Linear,
            stroke: stroke(1.0),
            hit: None,
        });
        s.marks.push(Mark::Path {
            pts: vec![Pt::new(0.0, 0.0), Pt::new(f32::NAN, 1.0)],
            curve: Curve::Linear,
            stroke: stroke(1.0),
            hit: None,
        });
        s.marks.push(Mark::Rect {
            rect: Rect {
                x: f32::INFINITY,
                y: 0.0,
                w: 1.0,
                h: 1.0,
            },
            fill: Fill { color: RED },
            hit: None,
        });
        s.marks.push(Mark::Point {
            at: Pt::new(1.0, 1.0),
            radius: 0.0,
            style: PointStyle {
                fill: RED,
                stroke: None,
            },
            hit: None,
        });
        assert_eq!(
            render_svg(&s, &SvgOptions::default()),
            render_svg(&scene(), &SvgOptions::default())
        );
    }

    #[test]
    fn snapped_line_uses_snapped_geometry_and_width() {
        let mut s = scene();
        let mut st = stroke(0.5);
        st.snap = true;
        st.dash = Some(Dash {
            pattern: vec![4.0, 2.0],
            offset: 0.0,
        });
        s.push(Mark::Line {
            a: Pt::new(0.0, 10.0),
            b: Pt::new(5.0, 10.0),
            stroke: st,
        });
        let svg = render_svg(&s, &SvgOptions::default());
        assert!(svg.contains(
            r##"<line x1="0" y1="10.5" x2="5" y2="10.5" stroke="#ff0000" stroke-width="1" stroke-linecap="butt" stroke-dasharray="4 2"/>"##
        ));
    }
}
