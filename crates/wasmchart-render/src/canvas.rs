//! Canvas2D renderer: draws a `Scene` onto an `HtmlCanvasElement`.

use std::f64::consts::TAU;

use wasm_bindgen::JsCast;
use wasmchart_core::scene::{
    Cap, Color, Join, MITER_LIMIT, Mark, Pt, Scene, Size, Stroke, flatten, snap_line,
};
use wasmchart_core::theme::Rgba;
use web_sys::{CanvasRenderingContext2d, HtmlCanvasElement};

use crate::canvas2d::css_rgba;
use crate::{RenderError, Renderer};

/// Draws scenes through Canvas2D. The canvas's CSS size is the caller's job; this sets the
/// backing store to `round(size * dpr)` and draws in CSS px through a `dpr` transform.
pub struct CanvasRenderer {
    canvas: HtmlCanvasElement,
    ctx: CanvasRenderingContext2d,
    backing: (u32, u32),
}

/// Colour strings cached for one `render` call (a scene has few distinct colours).
#[derive(Default)]
struct Colors(Vec<(Color, String)>);

impl Colors {
    fn get(&mut self, c: Color) -> &str {
        let i = match self.0.iter().position(|(k, _)| *k == c) {
            Some(i) => i,
            None => {
                let rgba = Rgba {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                    a: c.a,
                };
                self.0.push((c, css_rgba(rgba)));
                self.0.len() - 1
            }
        };
        &self.0[i].1
    }
}

impl CanvasRenderer {
    /// Takes the canvas's `'2d'` context. `NoContext` when there is none (for example the
    /// canvas already holds another context type).
    pub fn new(canvas: HtmlCanvasElement) -> Result<Self, RenderError> {
        let ctx = canvas
            .get_context("2d")
            .ok()
            .flatten()
            .and_then(|c| c.dyn_into::<CanvasRenderingContext2d>().ok())
            .ok_or(RenderError::NoContext)?;
        let backing = (canvas.width(), canvas.height());
        Ok(CanvasRenderer {
            canvas,
            ctx,
            backing,
        })
    }

    /// Sets the backing store size, only when it changed (setting clears the canvas).
    fn set_backing(&mut self, w: u32, h: u32) {
        if self.backing != (w, h) {
            self.canvas.set_width(w);
            self.canvas.set_height(h);
            self.backing = (w, h);
        }
    }

    fn apply_stroke(&self, stroke: &Stroke, width: f32, colors: &mut Colors) {
        let ctx = &self.ctx;
        ctx.set_stroke_style_str(colors.get(stroke.color));
        ctx.set_line_width(f64::from(width));
        ctx.set_line_join(match stroke.join {
            Join::Miter => "miter",
            Join::Round => "round",
            Join::Bevel => "bevel",
        });
        ctx.set_line_cap(match stroke.cap {
            Cap::Butt => "butt",
            Cap::Round => "round",
            Cap::Square => "square",
        });
        ctx.set_miter_limit(f64::from(MITER_LIMIT));
        let dash = js_sys::Array::new();
        let mut offset = 0.0;
        if let Some(d) = &stroke.dash {
            for v in &d.pattern {
                dash.push(&f64::from(*v).into());
            }
            offset = f64::from(d.offset);
        }
        let _ = ctx.set_line_dash(&dash);
        ctx.set_line_dash_offset(offset);
    }

    fn draw_mark(&self, mark: &Mark, dpr: f32, colors: &mut Colors) {
        let ctx = &self.ctx;
        if !mark.is_finite() {
            return;
        }
        match mark {
            Mark::Rect { rect, fill, .. } => {
                ctx.set_fill_style_str(colors.get(fill.color));
                ctx.fill_rect(
                    f64::from(rect.x),
                    f64::from(rect.y),
                    f64::from(rect.w),
                    f64::from(rect.h),
                );
            }
            Mark::Path {
                pts, curve, stroke, ..
            } => {
                if pts.len() < 2 || !stroke_ok(stroke.width) {
                    return;
                }
                let pts = flatten(pts, *curve);
                self.apply_stroke(stroke, stroke.width, colors);
                ctx.begin_path();
                let mut it = pts.iter();
                if let Some(p) = it.next() {
                    ctx.move_to(f64::from(p.x), f64::from(p.y));
                }
                for p in it {
                    ctx.line_to(f64::from(p.x), f64::from(p.y));
                }
                ctx.stroke();
            }
            Mark::Line { a, b, stroke } => {
                if !stroke_ok(stroke.width) {
                    return;
                }
                let (a, b, width) = if stroke.snap {
                    snap_line(*a, *b, stroke.width, dpr)
                } else {
                    (*a, *b, stroke.width)
                };
                self.apply_stroke(stroke, width, colors);
                ctx.begin_path();
                segment(ctx, a, b);
                ctx.stroke();
            }
            Mark::Point {
                at, radius, style, ..
            } => {
                if *radius <= 0.0 {
                    return;
                }
                ctx.set_fill_style_str(colors.get(style.fill));
                ctx.begin_path();
                let _ = ctx.arc(
                    f64::from(at.x),
                    f64::from(at.y),
                    f64::from(*radius),
                    0.0,
                    TAU,
                );
                ctx.fill();
                if let Some(stroke) = &style.stroke
                    && stroke_ok(stroke.width)
                {
                    self.apply_stroke(stroke, stroke.width, colors);
                    ctx.stroke();
                }
            }
            // The DOM label layer draws text (WART-23).
            Mark::Text { .. } => {}
        }
    }
}

fn segment(ctx: &CanvasRenderingContext2d, a: Pt, b: Pt) {
    ctx.move_to(f64::from(a.x), f64::from(a.y));
    ctx.line_to(f64::from(b.x), f64::from(b.y));
}

fn stroke_ok(width: f32) -> bool {
    width.is_finite() && width > 0.0
}

impl Renderer for CanvasRenderer {
    fn render(&mut self, scene: &Scene, size: Size, dpr: f32) {
        let valid = size.w.is_finite()
            && size.h.is_finite()
            && dpr.is_finite()
            && size.w > 0.0
            && size.h > 0.0
            && dpr > 0.0;
        if !valid {
            self.set_backing(0, 0);
            return;
        }
        let w = (f64::from(size.w) * f64::from(dpr)).round();
        let h = (f64::from(size.h) * f64::from(dpr)).round();
        // Past what a canvas can hold, `as u32` saturates; the browser then ignores the size.
        self.set_backing(w as u32, h as u32);

        let mut colors = Colors::default();
        let ctx = &self.ctx;
        let _ = ctx.set_transform(1.0, 0.0, 0.0, 1.0, 0.0, 0.0);
        ctx.set_fill_style_str(colors.get(scene.background));
        ctx.fill_rect(
            0.0,
            0.0,
            f64::from(self.canvas.width()),
            f64::from(self.canvas.height()),
        );
        let d = f64::from(dpr);
        let _ = ctx.set_transform(d, 0.0, 0.0, d, 0.0, 0.0);
        for mark in &scene.marks {
            self.draw_mark(mark, dpr, &mut colors);
        }
    }
}
