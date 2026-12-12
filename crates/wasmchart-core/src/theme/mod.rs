//! Theme tokens and the light and dark presets.
//!
//! A [`Theme`] is the one set of named values (colours, fonts, sizes, spacing) every chart is
//! drawn from. [`Theme::layout_style`] and [`Theme::guide_style`] derive the styles that layout
//! and guides read. All sizes are CSS px; colours are opaque sRGB. The base `unit` is 8 px and
//! documents where the spacing values come from; nothing reads it.
//!
//! | Token | Light | Dark |
//! |---|---|---|
//! | background | `#ffffff` | `#0d1117` |
//! | text | `#1f2328` | `#e6edf3` |
//! | text_muted | `#59636e` | `#9198a1` |
//! | axis | `#8c959f` | `#6e7681` |
//! | grid | `#e6e8eb` | `#262c36` |
//! | palette | `#0072B2 #E69F00 #009E73 #D55E00 #56B4E9 #CC79A7 #F0E442` | same |
//! | font_family | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | same |
//! | title size / weight | 14 / 600 | same |
//! | axis title size / weight | 12 / 500 | same |
//! | tick label size / weight | 12 / 400 | same |
//! | legend size / weight | 12 / 400 | same |
//! | series_width / axis_width / grid_width | 2 / 1 / 1 | same |
//! | unit / padding | 8 / 16 | same |
//! | title_gap, axis_title_gap, legend_gap | 8 | same |
//! | tick_length, tick_padding | 4, 4 | same |
//! | min_label_gap | 8 | same |
//! | min_tick_spacing_x / _y | 80 / 40 | same |
//! | legend_swatch, legend_swatch_gap, legend_item_gap, legend_row_gap | 12, 4, 16, 4 | same |

mod dark;
mod light;

use crate::guide::GuideStyle;
use crate::layout::LayoutStyle;
use crate::scene::{Cap, Color, Font, Join, Stroke};

pub(crate) const FONT_FAMILY: &str = "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif";

/// Okabe-Ito without black, the same in both presets (P8).
pub(crate) const PALETTE: [Color; 7] = [
    Color::rgb(0x00, 0x72, 0xb2),
    Color::rgb(0xe6, 0x9f, 0x00),
    Color::rgb(0x00, 0x9e, 0x73),
    Color::rgb(0xd5, 0x5e, 0x00),
    Color::rgb(0x56, 0xb4, 0xe9),
    Color::rgb(0xcc, 0x79, 0xa7),
    Color::rgb(0xf0, 0xe4, 0x42),
];

/// Every colour, font, size and spacing value of a chart (values in the module docs).
#[derive(Clone, Debug, PartialEq)]
pub struct Theme {
    pub background: Color,
    pub text: Color,
    pub text_muted: Color,
    pub axis: Color,
    pub grid: Color,
    /// Series colours, in cycling order.
    pub palette: Vec<Color>,
    pub font_family: String,
    pub title_size: f32,
    pub title_weight: u16,
    pub axis_title_size: f32,
    pub axis_title_weight: u16,
    pub tick_label_size: f32,
    pub tick_label_weight: u16,
    pub legend_size: f32,
    pub legend_weight: u16,
    pub series_width: f32,
    pub axis_width: f32,
    pub grid_width: f32,
    /// Base spacing unit; documentation only, nothing reads it.
    pub unit: f32,
    /// Space around the whole chart.
    pub padding: f32,
    pub title_gap: f32,
    pub axis_title_gap: f32,
    pub legend_gap: f32,
    pub tick_length: f32,
    pub tick_padding: f32,
    pub min_label_gap: f32,
    pub min_tick_spacing_x: f32,
    pub min_tick_spacing_y: f32,
    pub legend_swatch: f32,
    pub legend_swatch_gap: f32,
    pub legend_item_gap: f32,
    pub legend_row_gap: f32,
}

impl Theme {
    /// The light preset, the default.
    pub fn light() -> Theme {
        light::theme()
    }

    /// The dark preset.
    pub fn dark() -> Theme {
        dark::theme()
    }

    /// `"light"` or `"dark"` (exact, case-sensitive); `None` for anything else.
    pub fn by_name(name: &str) -> Option<Theme> {
        match name {
            "light" => Some(Theme::light()),
            "dark" => Some(Theme::dark()),
            _ => None,
        }
    }

    fn font(&self, size: f32, weight: u16) -> Font {
        Font {
            family: self.font_family.clone(),
            size,
            weight,
            italic: false,
        }
    }

    fn stroke(color: Color, width: f32) -> Stroke {
        Stroke {
            color,
            width,
            dash: None,
            join: Join::Miter,
            cap: Cap::Butt,
            snap: true,
        }
    }

    /// The spacing and fonts layout reads.
    pub fn layout_style(&self) -> LayoutStyle {
        LayoutStyle {
            padding: self.padding,
            title_font: self.font(self.title_size, self.title_weight),
            title_gap: self.title_gap,
            tick_font: self.font(self.tick_label_size, self.tick_label_weight),
            tick_length: self.tick_length,
            tick_padding: self.tick_padding,
            axis_title_font: self.font(self.axis_title_size, self.axis_title_weight),
            axis_title_gap: self.axis_title_gap,
            legend_font: self.font(self.legend_size, self.legend_weight),
            legend_swatch: self.legend_swatch,
            legend_swatch_gap: self.legend_swatch_gap,
            legend_item_gap: self.legend_item_gap,
            legend_row_gap: self.legend_row_gap,
            legend_gap: self.legend_gap,
        }
    }

    /// The strokes, fonts, colours and spacing the guide marks read.
    pub fn guide_style(&self) -> GuideStyle {
        GuideStyle {
            axis: Self::stroke(self.axis, self.axis_width),
            tick: Self::stroke(self.axis, self.axis_width),
            grid: Self::stroke(self.grid, self.grid_width),
            tick_length: self.tick_length,
            tick_padding: self.tick_padding,
            tick_label_font: self.font(self.tick_label_size, self.tick_label_weight),
            tick_label_color: self.text_muted,
            min_label_gap: self.min_label_gap,
            axis_title_font: self.font(self.axis_title_size, self.axis_title_weight),
            axis_title_color: self.text,
            title_font: self.font(self.title_size, self.title_weight),
            title_color: self.text,
            min_tick_spacing_x: self.min_tick_spacing_x,
            min_tick_spacing_y: self.min_tick_spacing_y,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(c: Color) -> String {
        assert_eq!(c.a, 255);
        format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b)
    }

    fn shared(t: &Theme) {
        let palette: Vec<String> = t.palette.iter().map(|c| hex(*c)).collect();
        assert_eq!(
            palette,
            [
                "#0072b2", "#e69f00", "#009e73", "#d55e00", "#56b4e9", "#cc79a7", "#f0e442"
            ]
        );
        assert_eq!(
            t.font_family,
            "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif"
        );
        assert_eq!((t.title_size, t.title_weight), (14.0, 600));
        assert_eq!((t.axis_title_size, t.axis_title_weight), (12.0, 500));
        assert_eq!((t.tick_label_size, t.tick_label_weight), (12.0, 400));
        assert_eq!((t.legend_size, t.legend_weight), (12.0, 400));
        assert_eq!(
            (t.series_width, t.axis_width, t.grid_width),
            (2.0, 1.0, 1.0)
        );
        assert_eq!((t.unit, t.padding), (8.0, 16.0));
        assert_eq!(
            (t.title_gap, t.axis_title_gap, t.legend_gap),
            (8.0, 8.0, 8.0)
        );
        assert_eq!((t.tick_length, t.tick_padding), (4.0, 4.0));
        assert_eq!(t.min_label_gap, 8.0);
        assert_eq!((t.min_tick_spacing_x, t.min_tick_spacing_y), (80.0, 40.0));
        assert_eq!(
            (
                t.legend_swatch,
                t.legend_swatch_gap,
                t.legend_item_gap,
                t.legend_row_gap
            ),
            (12.0, 4.0, 16.0, 4.0)
        );
    }

    #[test]
    fn light_values() {
        let t = Theme::light();
        assert_eq!(hex(t.background), "#ffffff");
        assert_eq!(hex(t.text), "#1f2328");
        assert_eq!(hex(t.text_muted), "#59636e");
        assert_eq!(hex(t.axis), "#8c959f");
        assert_eq!(hex(t.grid), "#e6e8eb");
        shared(&t);
    }

    #[test]
    fn dark_values() {
        let t = Theme::dark();
        assert_eq!(hex(t.background), "#0d1117");
        assert_eq!(hex(t.text), "#e6edf3");
        assert_eq!(hex(t.text_muted), "#9198a1");
        assert_eq!(hex(t.axis), "#6e7681");
        assert_eq!(hex(t.grid), "#262c36");
        shared(&t);
    }

    #[test]
    fn by_name_is_exact() {
        assert_eq!(Theme::by_name("light"), Some(Theme::light()));
        assert_eq!(Theme::by_name("dark"), Some(Theme::dark()));
        assert_eq!(Theme::by_name("blue"), None);
        assert_eq!(Theme::by_name("Light"), None);
        assert_eq!(Theme::by_name(""), None);
    }

    fn luminance(c: Color) -> f64 {
        let lin = |v: u8| {
            let s = f64::from(v) / 255.0;
            if s <= 0.03928 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
    }

    #[test]
    fn text_contrast_is_at_least_4_5() {
        for t in [Theme::light(), Theme::dark()] {
            let (a, b) = (luminance(t.text), luminance(t.background));
            let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
            assert!(ratio >= 4.5, "contrast {ratio}");
        }
    }

    #[test]
    fn styles_come_from_the_tokens() {
        for t in [Theme::light(), Theme::dark()] {
            let l = t.layout_style();
            assert_eq!(l.padding, t.padding);
            assert_eq!(l.title_font.size, t.title_size);
            assert_eq!(l.title_font.weight, t.title_weight);
            assert_eq!(l.title_font.family, t.font_family);
            assert!(!l.title_font.italic);
            assert_eq!(l.title_gap, t.title_gap);
            assert_eq!(l.tick_font.size, t.tick_label_size);
            assert_eq!(l.tick_font.weight, t.tick_label_weight);
            assert_eq!(l.tick_length, t.tick_length);
            assert_eq!(l.tick_padding, t.tick_padding);
            assert_eq!(l.axis_title_font.size, t.axis_title_size);
            assert_eq!(l.axis_title_font.weight, t.axis_title_weight);
            assert_eq!(l.axis_title_gap, t.axis_title_gap);
            assert_eq!(l.legend_font.size, t.legend_size);
            assert_eq!(l.legend_font.weight, t.legend_weight);
            assert_eq!(l.legend_swatch, t.legend_swatch);
            assert_eq!(l.legend_swatch_gap, t.legend_swatch_gap);
            assert_eq!(l.legend_item_gap, t.legend_item_gap);
            assert_eq!(l.legend_row_gap, t.legend_row_gap);
            assert_eq!(l.legend_gap, t.legend_gap);

            let g = t.guide_style();
            assert_eq!(g.axis, Theme::stroke(t.axis, t.axis_width));
            assert_eq!(g.tick, g.axis);
            assert_eq!(g.grid, Theme::stroke(t.grid, t.grid_width));
            assert_eq!(g.tick_length, t.tick_length);
            assert_eq!(g.tick_padding, t.tick_padding);
            assert_eq!(g.tick_label_font, l.tick_font);
            assert_eq!(g.tick_label_color, t.text_muted);
            assert_eq!(g.min_label_gap, t.min_label_gap);
            assert_eq!(g.axis_title_font, l.axis_title_font);
            assert_eq!(g.axis_title_color, t.text);
            assert_eq!(g.title_font, l.title_font);
            assert_eq!(g.title_color, t.text);
            assert_eq!(g.min_tick_spacing_x, t.min_tick_spacing_x);
            assert_eq!(g.min_tick_spacing_y, t.min_tick_spacing_y);
        }
    }
}
