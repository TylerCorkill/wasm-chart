//! The light preset. Values are literals from the WART-20 token table (P7, P8).

use super::{FONT_FAMILY, PALETTE, Theme};
use crate::scene::Color;

pub(super) fn theme() -> Theme {
    Theme {
        background: Color::rgb(0xff, 0xff, 0xff),
        text: Color::rgb(0x1f, 0x23, 0x28),
        text_muted: Color::rgb(0x59, 0x63, 0x6e),
        axis: Color::rgb(0x8c, 0x95, 0x9f),
        grid: Color::rgb(0xe6, 0xe8, 0xeb),
        palette: PALETTE.to_vec(),
        font_family: FONT_FAMILY.to_string(),
        title_size: 14.0,
        title_weight: 600,
        axis_title_size: 12.0,
        axis_title_weight: 500,
        tick_label_size: 12.0,
        tick_label_weight: 400,
        legend_size: 12.0,
        legend_weight: 400,
        series_width: 2.0,
        axis_width: 1.0,
        grid_width: 1.0,
        unit: 8.0,
        padding: 16.0,
        title_gap: 8.0,
        axis_title_gap: 8.0,
        legend_gap: 8.0,
        tick_length: 4.0,
        tick_padding: 4.0,
        min_label_gap: 8.0,
        min_tick_spacing_x: 80.0,
        min_tick_spacing_y: 40.0,
        legend_swatch: 12.0,
        legend_swatch_gap: 4.0,
        legend_item_gap: 16.0,
        legend_row_gap: 4.0,
    }
}
