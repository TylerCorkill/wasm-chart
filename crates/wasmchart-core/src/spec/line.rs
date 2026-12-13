//! The line chart spec.

use serde::{Deserialize, Serialize};

use super::common::{AxisSpec, CommonSpec, DataSlot, ScaleKind, ThemeName};
use super::validate::{Validate, dataset, numeric_column};
use crate::data::{Column, DataSet};
use crate::error::SpecError;
use crate::scene::Color;

/// How a line joins its points.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum CurveKind {
    /// Straight segments.
    Linear,
    /// Steps.
    Step,
    /// Monotone cubic interpolation.
    Monotone,
}

/// One line of a line chart.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeriesSpec {
    /// Unique id of the series.
    pub id: String,
    /// Display name (legend, tooltip).
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub name: Option<String>,
    /// The series' data, with the columns named by `x.field` and `y.field`.
    #[cfg_attr(feature = "ts", tsify(type = "DataInput"))]
    pub data: DataSlot,
    /// Colour override: `#rgb`, `#rrggbb` or `#rrggbbaa`.
    ///
    /// @default the next colour of the theme palette
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub color: Option<String>,
    /// Override of the chart's `markers` for this series.
    ///
    /// @default the chart's `markers`
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub markers: Option<bool>,
}

impl SeriesSpec {
    /// The colour override, parsed; `None` when omitted or not a valid hex colour
    /// (validation rejects the latter).
    pub fn color(&self) -> Option<Color> {
        parse_hex_color(self.color.as_deref()?)
    }
}

fn parse_hex_color(s: &str) -> Option<Color> {
    let hex = s.strip_prefix('#')?;
    if !hex.is_ascii() {
        return None;
    }
    let digit = |i: usize| u8::from_str_radix(&hex[i..=i], 16).ok();
    let pair = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    match hex.len() {
        3 => Some(Color {
            r: digit(0)? * 17,
            g: digit(1)? * 17,
            b: digit(2)? * 17,
            a: 255,
        }),
        6 | 8 => Some(Color {
            r: pair(0)?,
            g: pair(2)?,
            b: pair(4)?,
            a: if hex.len() == 8 { pair(6)? } else { 255 },
        }),
        _ => None,
    }
}

/// A line chart: one or more series over shared x and y axes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "camelCase", from = "LineRaw")]
pub struct LineSpec {
    /// Title, theme, tooltip and accessible name.
    #[serde(flatten)]
    pub common: CommonSpec,
    /// The x axis; `field` is required.
    pub x: AxisSpec,
    /// The y axis; `field` is required, time scale is not allowed.
    pub y: AxisSpec,
    /// The lines. An empty array is a valid, empty chart.
    pub series: Vec<SeriesSpec>,
    /// How points are joined.
    ///
    /// @default 'linear'
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub curve: Option<CurveKind>,
    /// Show the legend.
    ///
    /// @default true with 2 or more series, false with 1
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub legend: Option<bool>,
    /// Draw point markers.
    ///
    /// @default false
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub markers: Option<bool>,
}

/// What `LineSpec` is deserialised from. serde_path_to_error loses the path of errors inside
/// `#[serde(flatten)]` fields, so the flattened `CommonSpec` is spelled out here and regrouped.
/// The round-trip test in `tests.rs` keeps the two in step.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LineRaw {
    title: Option<String>,
    theme: Option<ThemeName>,
    tooltip: Option<bool>,
    aria_label: Option<String>,
    x: AxisSpec,
    y: AxisSpec,
    series: Vec<SeriesSpec>,
    curve: Option<CurveKind>,
    legend: Option<bool>,
    markers: Option<bool>,
}

impl From<LineRaw> for LineSpec {
    fn from(r: LineRaw) -> Self {
        LineSpec {
            common: CommonSpec {
                title: r.title,
                theme: r.theme,
                tooltip: r.tooltip,
                aria_label: r.aria_label,
            },
            x: r.x,
            y: r.y,
            series: r.series,
            curve: r.curve,
            legend: r.legend,
            markers: r.markers,
        }
    }
}

const UTC_ONLY_TIME: &str = "only valid with scale \"time\"";

impl LineSpec {
    /// The `field` of an axis; the axis rules have run (and required it) before this is used.
    fn field(axis: &AxisSpec) -> &str {
        axis.field.as_deref().unwrap_or_default()
    }

    /// Every series' x column is a time column (a missing column or dataset counts as not time).
    /// True for no series.
    fn x_is_time(&self, data: &[DataSet]) -> bool {
        let name = Self::field(&self.x);
        self.series.iter().all(|s| {
            data.get(s.data.index as usize)
                .and_then(|d| d.get(name))
                .is_some_and(|c| matches!(c, Column::Time(_)))
        })
    }

    fn validate_axis(
        &self,
        name: &str,
        axis: &AxisSpec,
        data: &[DataSet],
    ) -> Result<(), SpecError> {
        let is_x = name == "x";
        if axis.field.is_none() {
            return Err(SpecError::new(format!("{name}.field"), "required"));
        }
        if !is_x && axis.scale == Some(ScaleKind::Time) {
            return Err(SpecError::new(
                format!("{name}.scale"),
                "time scale is only supported on x",
            ));
        }
        if axis.utc == Some(true) {
            let allowed = match axis.scale {
                Some(scale) => scale == ScaleKind::Time,
                None => is_x && self.x_is_time(data),
            };
            if !allowed {
                return Err(SpecError::new(format!("{name}.utc"), UTC_ONLY_TIME));
            }
        }
        if axis.normalize.is_some() {
            return Err(SpecError::new(
                format!("{name}.normalize"),
                "only valid for histograms",
            ));
        }
        Ok(())
    }
}

impl Validate for LineSpec {
    const TOP_LEVEL_KEYS: &'static [&'static str] = &[
        "type",
        "title",
        "theme",
        "tooltip",
        "ariaLabel",
        "x",
        "y",
        "series",
        "curve",
        "legend",
        "markers",
    ];

    fn validate(&self, data: &[DataSet]) -> Result<(), SpecError> {
        self.validate_axis("x", &self.x, data)?;
        self.validate_axis("y", &self.y, data)?;
        let (xf, yf) = (Self::field(&self.x), Self::field(&self.y));
        for (i, s) in self.series.iter().enumerate() {
            if self.series[..i].iter().any(|p| p.id == s.id) {
                return Err(SpecError::new(
                    format!("series[{i}].id"),
                    format!("duplicate id \"{}\"", s.id),
                ));
            }
            let path = format!("series[{i}].data");
            let ds = dataset(data, &s.data, &path)?;
            numeric_column(ds, &path, xf)?;
            numeric_column(ds, &path, yf)?;
            if s.color.is_some() && s.color().is_none() {
                return Err(SpecError::new(
                    format!("series[{i}].color"),
                    "expected a hex colour like \"#0072B2\"",
                ));
            }
        }
        crate::charts::line_validate::validate_line(self, data)
    }
}
