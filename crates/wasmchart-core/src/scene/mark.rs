//! Styles and marks. Every length is CSS px in chart space (origin top-left, y down).

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use super::geom::{Color, Pt, Rect};

/// Miter limit shared by every renderer (SVG, Canvas2D, GPU).
pub const MITER_LIMIT: f32 = 4.0;

/// Solid fill.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fill {
    /// Fill colour.
    pub color: Color,
}

/// Line join style.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Join {
    /// Sharp corner, limited by [`MITER_LIMIT`].
    Miter,
    /// Rounded corner.
    Round,
    /// Flattened corner.
    Bevel,
}

/// Line cap style.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Cap {
    /// Flat end at the endpoint.
    Butt,
    /// Semicircle past the endpoint.
    Round,
    /// Half-width square past the endpoint.
    Square,
}

/// Dash pattern in CSS px: alternating dash and gap lengths, plus a start offset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Dash {
    /// 2 or 4 entries, all greater than zero (dash, gap[, dash, gap]), in CSS px.
    pub pattern: Vec<f32>,
    /// Distance into the pattern at which the line starts, in CSS px.
    pub offset: f32,
}

impl Dash {
    /// Validates the pattern: 2 or 4 entries, all finite and greater than zero.
    pub fn new(pattern: Vec<f32>, offset: f32) -> Result<Dash, String> {
        if pattern.len() != 2 && pattern.len() != 4 {
            return Err(format!(
                "dash pattern needs 2 or 4 entries, got {}",
                pattern.len()
            ));
        }
        if pattern.iter().any(|v| !v.is_finite() || *v <= 0.0) {
            return Err("dash pattern entries must be finite and greater than zero".to_string());
        }
        Ok(Dash { pattern, offset })
    }
}

/// Stroke style. `width` is in CSS px.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stroke {
    /// Stroke colour.
    pub color: Color,
    /// Stroke width in CSS px.
    pub width: f32,
    /// Optional dash pattern.
    #[serde(default)]
    pub dash: Option<Dash>,
    /// Join style.
    pub join: Join,
    /// Cap style.
    pub cap: Cap,
    /// Snap horizontal or vertical lines to device pixels (see `snap_line`).
    pub snap: bool,
}

/// Style of a [`Mark::Point`] circle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PointStyle {
    /// Fill colour of the disc.
    pub fill: Color,
    /// Optional outline, drawn centred on the circle edge.
    #[serde(default)]
    pub stroke: Option<Stroke>,
}

/// Font description. `size` is in CSS px (the em box).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Font {
    /// CSS font-family list.
    pub family: String,
    /// Size in CSS px.
    pub size: f32,
    /// CSS font weight, 100 to 900.
    pub weight: u16,
    /// Italic style.
    pub italic: bool,
}

/// Horizontal text anchor relative to `at`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HAlign {
    /// Text starts at `at`.
    Start,
    /// Text is centred on `at`.
    Middle,
    /// Text ends at `at`.
    End,
}

/// Vertical text anchor relative to `at`, measured on the em box (`font.size`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VAlign {
    /// Em box top at `at`.
    Top,
    /// Em box centred on `at`.
    Middle,
    /// Em box bottom at `at`.
    Bottom,
}

/// Text anchor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Anchor {
    /// Horizontal anchor.
    pub h: HAlign,
    /// Vertical anchor.
    pub v: VAlign,
}

/// What a text mark is for (lets the DOM label layer style and expose it).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TextRole {
    /// Chart title.
    Title,
    /// Axis title.
    AxisTitle,
    /// Axis tick label.
    TickLabel,
    /// Legend entry.
    Legend,
    /// Anything else.
    Other,
}

/// How path points are joined. Renderers only draw polylines: [`flatten`] turns the other
/// curves into one (X6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Curve {
    /// Straight segments between points.
    Linear,
    /// Step-after: hold each y until the next x, then jump.
    Step,
    /// Monotone cubic interpolation in x (d3 `curveMonotoneX`).
    Monotone,
}

/// Identifies the data item a mark represents, for hit testing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HitRef {
    /// Series index.
    pub series: u32,
    /// Data index within the series. For a Path this is the index of the first vertex.
    pub index: u32,
}

/// One drawable item. Coordinates are CSS px, chart space (origin top-left, y down).
/// Draw order is the order in [`Scene::marks`](super::Scene::marks).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Mark {
    /// Filled rectangle.
    Rect {
        /// Rectangle in CSS px.
        rect: Rect,
        /// Fill.
        fill: Fill,
        /// Hit-test reference.
        #[serde(default)]
        hit: Option<HitRef>,
    },
    /// Stroked polyline (after flattening `curve`). Fewer than 2 points draws nothing.
    Path {
        /// Vertices in CSS px; all finite. Gaps are separate Path marks.
        pts: Vec<Pt>,
        /// Curve through the vertices.
        curve: Curve,
        /// Stroke.
        stroke: Stroke,
        /// Hit-test reference; vertex `i` is `index + i`.
        #[serde(default)]
        hit: Option<HitRef>,
    },
    /// A single straight segment.
    Line {
        /// Start in CSS px.
        a: Pt,
        /// End in CSS px.
        b: Pt,
        /// Stroke.
        stroke: Stroke,
    },
    /// A circle, drawn natively by every renderer (never tessellated into a Path).
    /// A radius of 0 or less draws nothing.
    Point {
        /// Centre in CSS px.
        at: Pt,
        /// Radius in CSS px.
        radius: f32,
        /// Fill and optional outline.
        style: PointStyle,
        /// Hit-test reference.
        #[serde(default)]
        hit: Option<HitRef>,
    },
    /// A text label. Raster renderers skip it (the DOM label layer draws it); SVG draws it.
    Text {
        /// Anchor position in CSS px.
        at: Pt,
        /// The string.
        text: String,
        /// Font.
        font: Font,
        /// How the text is placed relative to `at`.
        anchor: Anchor,
        /// Text colour.
        color: Color,
        /// Rotation about `at` in degrees, clockwise positive.
        rotate_deg: f32,
        /// Purpose of the label.
        role: TextRole,
    },
}

impl Mark {
    /// True when every coordinate (and radius) of the mark is finite.
    pub fn is_finite(&self) -> bool {
        match self {
            Mark::Rect { rect, .. } => rect.is_finite(),
            Mark::Path { pts, .. } => pts.iter().all(|p| p.is_finite()),
            Mark::Line { a, b, .. } => a.is_finite() && b.is_finite(),
            Mark::Point { at, radius, .. } => at.is_finite() && radius.is_finite(),
            Mark::Text { at, rotate_deg, .. } => at.is_finite() && rotate_deg.is_finite(),
        }
    }
}

/// Returns the polyline a renderer draws for `pts` under `curve`. Every renderer draws
/// paths through this and only ever draws polylines. Identity for [`Curve::Linear`] and for
/// fewer than 2 points; see [`super::curve`] for the other two.
pub fn flatten(pts: &[Pt], curve: Curve) -> Cow<'_, [Pt]> {
    if pts.len() < 2 {
        return Cow::Borrowed(pts);
    }
    match curve {
        Curve::Linear => Cow::Borrowed(pts),
        Curve::Step => Cow::Owned(super::curve::step_after(pts)),
        Curve::Monotone => Cow::Owned(super::curve::monotone_x(pts)),
    }
}
