//! The histogram spec.

use std::fmt;

use serde::de::{self, DeserializeOwned, MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use super::common::{AxisSpec, CommonSpec, DataSlot, ScaleKind, ThemeName};
use super::validate::{Validate, at_message, dataset, numeric_column};
use crate::data::DataSet;
use crate::error::SpecError;

/// A rule for choosing the number of bins.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum BinMethod {
    /// Sturges' rule.
    Sturges,
    /// Scott's rule.
    Scott,
    /// The Freedman-Diaconis rule.
    FreedmanDiaconis,
}

/// How a histogram's values are binned. Exactly one of the four keys.
// `Deserialize` is written by hand to give the error order the spec ticket defines.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(untagged)]
pub enum BinsSpec {
    /// Choose the bin count by a rule.
    Method {
        /// The rule.
        method: BinMethod,
    },
    /// A fixed number of equal-width bins (at least 1).
    Count {
        /// The number of bins.
        count: u32,
    },
    /// Equal-width bins of this width (finite, greater than 0).
    Width {
        /// The bin width, in data units.
        width: f64,
    },
    /// Explicit bin edges (at least 2, finite, strictly increasing).
    Thresholds {
        /// The edges, in data units.
        thresholds: Vec<f64>,
    },
}

const BINS_KEYS: [&str; 4] = ["method", "count", "width", "thresholds"];

/// Parses one value of `bins`, reporting a failure at `bins.<key><sub-path>`.
fn typed<T: DeserializeOwned, E: de::Error>(key: &str, value: Value) -> Result<T, E> {
    serde_path_to_error::deserialize(value).map_err(|e| {
        let mut suffix = key.to_string();
        for seg in e.path().iter() {
            if let serde_path_to_error::Segment::Seq { index } = seg {
                suffix.push_str(&format!("[{index}]"));
            }
        }
        E::custom(at_message(&suffix, &e.inner().to_string()))
    })
}

struct BinsVisitor;

impl<'de> Visitor<'de> for BinsVisitor {
    type Value = BinsSpec;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a bins object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<BinsSpec, A::Error> {
        let mut entries: Vec<(String, Value)> = Vec::new();
        while let Some(entry) = map.next_entry::<String, Value>()? {
            entries.push(entry);
        }
        if let Some((key, _)) = entries
            .iter()
            .find(|(k, _)| !BINS_KEYS.contains(&k.as_str()))
        {
            return Err(de::Error::custom(format!("unknown field \"{key}\"")));
        }
        if entries.len() != 1 {
            return Err(de::Error::custom(
                "expected one of method, count, width or thresholds",
            ));
        }
        let (key, value) = entries.remove(0);
        Ok(match key.as_str() {
            "method" => BinsSpec::Method {
                method: typed(&key, value)?,
            },
            "count" => BinsSpec::Count {
                count: typed(&key, value)?,
            },
            "width" => BinsSpec::Width {
                width: typed(&key, value)?,
            },
            _ => BinsSpec::Thresholds {
                thresholds: typed(&key, value)?,
            },
        })
    }
}

impl<'de> Deserialize<'de> for BinsSpec {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_map(BinsVisitor)
    }
}

/// A histogram of one numeric column.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(tsify_next::Tsify))]
#[serde(rename_all = "camelCase", from = "HistogramRaw")]
pub struct HistogramSpec {
    /// Title, theme, tooltip and accessible name.
    #[serde(flatten)]
    pub common: CommonSpec,
    /// The data, with a numeric column named `values`.
    #[cfg_attr(feature = "ts", tsify(type = "DataInput"))]
    pub data: DataSlot,
    /// How to bin; the chart picks a default when omitted.
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub bins: Option<BinsSpec>,
    /// The x axis (linear only).
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub x: Option<AxisSpec>,
    /// The y axis (linear only); `normalize` goes here.
    #[cfg_attr(feature = "ts", tsify(optional))]
    pub y: Option<AxisSpec>,
}

/// What `HistogramSpec` is deserialised from; see `LineRaw` for why.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistogramRaw {
    title: Option<String>,
    theme: Option<ThemeName>,
    tooltip: Option<bool>,
    aria_label: Option<String>,
    data: DataSlot,
    bins: Option<BinsSpec>,
    x: Option<AxisSpec>,
    y: Option<AxisSpec>,
}

impl From<HistogramRaw> for HistogramSpec {
    fn from(r: HistogramRaw) -> Self {
        HistogramSpec {
            common: CommonSpec {
                title: r.title,
                theme: r.theme,
                tooltip: r.tooltip,
                aria_label: r.aria_label,
            },
            data: r.data,
            bins: r.bins,
            x: r.x,
            y: r.y,
        }
    }
}

fn validate_bins(bins: &BinsSpec) -> Result<(), SpecError> {
    match bins {
        BinsSpec::Method { .. } => {}
        BinsSpec::Count { count } => {
            if *count < 1 {
                return Err(SpecError::new("bins.count", "must be at least 1"));
            }
        }
        BinsSpec::Width { width } => {
            if !(width.is_finite() && *width > 0.0) {
                return Err(SpecError::new(
                    "bins.width",
                    "must be finite and greater than 0",
                ));
            }
        }
        BinsSpec::Thresholds { thresholds } => {
            if thresholds.len() < 2 {
                return Err(SpecError::new("bins.thresholds", "needs at least 2 values"));
            }
            let ok = thresholds.iter().all(|t| t.is_finite())
                && thresholds.windows(2).all(|w| w[0] < w[1]);
            if !ok {
                return Err(SpecError::new(
                    "bins.thresholds",
                    "must be finite and strictly increasing",
                ));
            }
        }
    }
    Ok(())
}

impl Validate for HistogramSpec {
    const TOP_LEVEL_KEYS: &'static [&'static str] = &[
        "type",
        "title",
        "theme",
        "tooltip",
        "ariaLabel",
        "data",
        "bins",
        "x",
        "y",
    ];

    fn validate(&self, data: &[DataSet]) -> Result<(), SpecError> {
        let ds = dataset(data, &self.data, "data")?;
        numeric_column(ds, "data", "values")?;
        if let Some(bins) = &self.bins {
            validate_bins(bins)?;
        }
        if let Some(x) = &self.x {
            if x.normalize.is_some() {
                return Err(SpecError::new("x.normalize", "only valid on y"));
            }
            if x.scale.is_some_and(|s| s != ScaleKind::Linear) {
                return Err(SpecError::new(
                    "x.scale",
                    "histograms support only \"linear\"",
                ));
            }
        }
        if let Some(y) = &self.y
            && y.scale.is_some_and(|s| s != ScaleKind::Linear)
        {
            return Err(SpecError::new(
                "y.scale",
                "histograms support only \"linear\"",
            ));
        }
        Ok(())
    }
}
