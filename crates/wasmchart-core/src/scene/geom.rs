//! Geometry and colour primitives.
//!
//! All lengths are CSS pixels (`f32`) in the chart's coordinate space: origin at the
//! top-left of the chart, y down. Renderers multiply by the device pixel ratio; the
//! scene never contains device pixels.

use serde::{Deserialize, Serialize};

/// A point in CSS px, chart space (origin top-left, y down).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Pt {
    /// Horizontal position in CSS px.
    pub x: f32,
    /// Vertical position in CSS px, growing downwards.
    pub y: f32,
}

impl Pt {
    /// Creates a point from CSS px coordinates.
    pub const fn new(x: f32, y: f32) -> Pt {
        Pt { x, y }
    }

    /// True when both coordinates are finite.
    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite()
    }
}

/// A size in CSS px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Size {
    /// Width in CSS px.
    pub w: f32,
    /// Height in CSS px.
    pub h: f32,
}

/// An axis-aligned rectangle in CSS px, chart space. [`Rect::new`] normalises
/// negative `w`/`h`; values built from JSON may be negative, so use [`Rect::bounds`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    /// Left edge in CSS px.
    pub x: f32,
    /// Top edge in CSS px.
    pub y: f32,
    /// Width in CSS px.
    pub w: f32,
    /// Height in CSS px.
    pub h: f32,
}

impl Rect {
    /// Creates a rectangle; a negative `w` or `h` is flipped so the result has
    /// non-negative extents covering the same area.
    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Rect {
        let (x0, y0, x1, y1) = Rect { x, y, w, h }.bounds();
        Rect {
            x: x0,
            y: y0,
            w: x1 - x0,
            h: y1 - y0,
        }
    }

    /// `(min_x, min_y, max_x, max_y)` in CSS px, valid for negative `w`/`h` too.
    pub fn bounds(&self) -> (f32, f32, f32, f32) {
        let x1 = self.x + self.w;
        let y1 = self.y + self.h;
        (
            self.x.min(x1),
            self.y.min(y1),
            self.x.max(x1),
            self.y.max(y1),
        )
    }

    /// True when all four fields are finite.
    pub fn is_finite(&self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.w.is_finite() && self.h.is_finite()
    }
}

/// Straight (not premultiplied) 8-bit sRGB colour with alpha.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Color {
    /// Red, 0 to 255.
    pub r: u8,
    /// Green, 0 to 255.
    pub g: u8,
    /// Blue, 0 to 255.
    pub b: u8,
    /// Alpha, 0 (transparent) to 255 (opaque).
    pub a: u8,
}

impl Color {
    /// Opaque colour from RGB.
    pub const fn rgb(r: u8, g: u8, b: u8) -> Color {
        Color { r, g, b, a: 255 }
    }
}
