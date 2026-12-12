//! Line chart styling (WART-31): series colours, markers and the legend.

use super::{Legend, LegendItem};
use crate::scene::Color;
use crate::spec::{LineSpec, SeriesSpec};
use crate::theme::Theme;

/// Colour of series `i`: its `color` override, else the palette entry `i % len` (P8).
pub(crate) fn series_color(s: &SeriesSpec, i: usize, theme: &Theme) -> Color {
    s.color()
        .unwrap_or_else(|| theme.palette[i % theme.palette.len()])
}

/// Whether series `s` draws point markers: its own `markers`, else the chart's, else off (P14).
pub(crate) fn markers_on(spec: &LineSpec, s: &SeriesSpec) -> bool {
    s.markers.or(spec.markers).unwrap_or(false)
}

/// The legend: shown when `legend` is true, or unset with 2 or more series; never for no
/// series (P4).
pub(crate) fn legend(spec: &LineSpec, theme: &Theme) -> Option<Legend> {
    let n = spec.series.len();
    if n == 0 || !spec.legend.unwrap_or(n >= 2) {
        return None;
    }
    let items = spec
        .series
        .iter()
        .enumerate()
        .map(|(i, s)| LegendItem {
            label: s.name.clone().unwrap_or_else(|| s.id.clone()),
            color: series_color(s, i, theme),
            marker: markers_on(spec, s),
        })
        .collect();
    Some(Legend { items })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::data::{Column, DataSet};
    use crate::guide::legend_marks;
    use crate::layout::Layout;
    use crate::scene::Rect;
    use crate::spec::parse_value;

    fn spec(extra: serde_json::Value, series: serde_json::Value) -> LineSpec {
        let mut v = json!({
            "type": "line", "x": { "field": "x" }, "y": { "field": "y" }, "series": series,
        });
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let d = DataSet::from_columns(
            "d",
            vec![
                ("x".to_string(), Column::F64(vec![0.0])),
                ("y".to_string(), Column::F64(vec![0.0])),
            ],
        )
        .unwrap();
        parse_value::<LineSpec>(v, &[d]).unwrap()
    }

    fn empty_layout() -> Layout {
        let z = Rect::new(0.0, 0.0, 0.0, 0.0);
        Layout {
            plot: z,
            title: None,
            x_axis: z,
            y_axis: z,
            x_title: None,
            y_title: None,
            legend: None,
            legend_items: Vec::new(),
        }
    }

    fn many(n: usize) -> serde_json::Value {
        (0..n)
            .map(|i| json!({ "id": format!("s{i}"), "data": { "$data": 0 } }))
            .collect()
    }

    #[test]
    fn colour_cycles_through_the_palette() {
        let t = Theme::light();
        let s = spec(json!({}), many(10));
        for (i, ser) in s.series.iter().enumerate() {
            assert_eq!(series_color(ser, i, &t), t.palette[i % 7]);
        }
        assert_eq!(series_color(&s.series[7], 7, &t), t.palette[0]);
    }

    #[test]
    fn override_wins_and_keeps_alpha() {
        let t = Theme::dark();
        let s = spec(
            json!({}),
            json!([{ "id": "a", "color": "#7F3FBF80", "data": { "$data": 0 } }]),
        );
        let c = series_color(&s.series[0], 0, &t);
        assert_eq!(c, s.series[0].color().unwrap());
        assert_ne!(c, t.palette[0]);
        assert_ne!(c.a, 255);
    }

    #[test]
    fn legend_marks_need_layout_rects() {
        let t = Theme::light();
        let l = legend(&spec(json!({}), many(3)), &t).unwrap();
        assert!(legend_marks(&l, &empty_layout(), &t).is_empty());
    }

    #[test]
    fn label_is_name_else_id_and_empty_name_stays() {
        let t = Theme::light();
        let s = spec(
            json!({}),
            json!([
                { "id": "a", "data": { "$data": 0 } },
                { "id": "b", "name": "", "data": { "$data": 0 } },
                { "id": "c", "name": "Cee", "data": { "$data": 0 } },
            ]),
        );
        let labels: Vec<_> = legend(&s, &t)
            .unwrap()
            .items
            .into_iter()
            .map(|i| i.label)
            .collect();
        assert_eq!(labels, ["a", "", "Cee"]);
    }

    #[test]
    fn when_the_legend_shows() {
        let t = Theme::light();
        assert!(legend(&spec(json!({ "legend": true }), many(0)), &t).is_none());
        assert_eq!(
            legend(&spec(json!({ "legend": true }), many(1)), &t)
                .unwrap()
                .items
                .len(),
            1
        );
        assert!(legend(&spec(json!({}), many(1)), &t).is_none());
        assert!(legend(&spec(json!({}), many(2)), &t).is_some());
        assert!(legend(&spec(json!({ "legend": false }), many(3)), &t).is_none());
    }
}
