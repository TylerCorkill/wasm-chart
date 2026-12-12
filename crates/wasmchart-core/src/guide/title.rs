//! The chart title mark.

use super::GuideStyle;
use crate::layout::Layout;
use crate::scene::{Anchor, HAlign, Mark, Pt, TextRole, VAlign};

/// The chart title, left-aligned over the plot (P3): anchor `Start`/`Top` at the top-left of
/// `layout.title`. No mark for `None`, an empty title, a `None` rect or a degenerate layout.
pub fn title_marks(layout: &Layout, title: Option<&str>, style: &GuideStyle) -> Vec<Mark> {
    let (Some(text), Some(rect)) = (title.filter(|t| !t.is_empty()), layout.title) else {
        return Vec::new();
    };
    if super::is_degenerate(layout) || !rect.x.is_finite() || !rect.y.is_finite() {
        return Vec::new();
    }
    vec![Mark::Text {
        at: Pt::new(rect.x, rect.y),
        text: text.to_string(),
        font: style.title_font.clone(),
        anchor: Anchor {
            h: HAlign::Start,
            v: VAlign::Top,
        },
        color: style.title_color,
        rotate_deg: 0.0,
        role: TextRole::Title,
    }]
}
