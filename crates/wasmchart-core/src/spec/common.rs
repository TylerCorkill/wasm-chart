//! Types shared by every chart spec.

use serde::{Deserialize, Serialize};

/// Axis scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum ScaleKind {
    /// Linear scale.
    Linear,
    /// Logarithmic scale.
    Log,
    /// Time scale (x axis of line charts only).
    Time,
}

/// Chart theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum ThemeName {
    /// Light theme (the default).
    Light,
    /// Dark theme.
    Dark,
}

/// How a histogram's bars are scaled (histogram y axis).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum Normalize {
    /// Number of values per bin.
    Count,
    /// Probability density.
    Density,
    /// Percent of all values.
    Percent,
}

/// One axis of a chart.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AxisSpec {
    /// The data column this axis shows (line charts; required there).
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub field: Option<String>,
    /// The scale; omitted means the chart's default.
    ///
    /// @default linear; a line chart's x axis is time when every x column holds Dates
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub scale: Option<ScaleKind>,
    /// Axis title.
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub label: Option<String>,
    /// Include zero in the domain.
    ///
    /// @default false
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub zero: Option<bool>,
    /// Format and tick time in UTC instead of local time (only with a time scale).
    ///
    /// @default false
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub utc: Option<bool>,
    /// Draw gridlines.
    ///
    /// @default true on the y axis, false on the x axis
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub grid: Option<bool>,
    /// Histogram normalisation (histogram y axis only).
    ///
    /// @default 'count'
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub normalize: Option<Normalize>,
}

/// Top-level fields shared by every chart spec.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CommonSpec {
    /// Chart title.
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub title: Option<String>,
    /// Colour theme; light when omitted.
    ///
    /// @default 'light'
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub theme: Option<ThemeName>,
    /// Show the hover tooltip; on when omitted.
    ///
    /// @default true
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub tooltip: Option<bool>,
    /// Accessible name of the chart; an empty string falls back to the title.
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub aria_label: Option<String>,
}

impl CommonSpec {
    /// Whether the tooltip is on (default `true`, P20).
    pub fn tooltip(&self) -> bool {
        self.tooltip.unwrap_or(true)
    }

    /// The `ariaLabel`, if given (no default; WART-41 applies the fallback, P21).
    pub fn aria_label(&self) -> Option<&str> {
        self.aria_label.as_deref()
    }

    /// The theme (default light, P6).
    pub fn theme(&self) -> ThemeName {
        self.theme.unwrap_or(ThemeName::Light)
    }
}

/// Where a `data` field's columns live: an index into the datasets that `extractData`
/// (WART-56) pulled out of the spec. In TypeScript the field shows as `DataInput`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DataSlot {
    /// Index into the dataset slice.
    #[serde(rename = "$data")]
    pub index: u32,
}
