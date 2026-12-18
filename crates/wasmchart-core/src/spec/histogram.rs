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
    ///
    /// @default `{ method: 'freedman-diaconis' }`, which falls back to Sturges' rule when the interquartile range is 0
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

fn check_bins(bins: &BinsSpec) -> Result<(), SpecError> {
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

/// The most thresholds a histogram may have: 1,001 edges make the 1,000-bin maximum (P18).
const MAX_THRESHOLDS: usize = 1001;

/// The rule that belongs to the binning transform (WART-33): at most 1,001 thresholds. The value
/// rules are in `check_bins`; this runs after them. Public so the benchmark fixture can call it.
pub fn validate_bins(bins: &BinsSpec) -> Result<(), SpecError> {
    if let BinsSpec::Thresholds { thresholds } = bins
        && thresholds.len() > MAX_THRESHOLDS
    {
        return Err(SpecError::new(
            "bins.thresholds",
            "must have at most 1001 values",
        ));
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
            check_bins(bins)?;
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
        if let Some(bins) = &self.bins {
            validate_bins(bins)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod threshold_cap_tests {
    use serde_json::json;

    use super::*;
    use crate::data::Column;
    use crate::spec::parse_value;
    use crate::transform::bin;

    fn parse(thresholds: Vec<f64>) -> Result<HistogramSpec, String> {
        let data = DataSet::from_columns(
            "data",
            vec![("values".to_string(), Column::F64(vec![0.5, 100.0]))],
        )
        .unwrap();
        let spec = json!({
            "type": "histogram", "data": { "$data": 0 }, "bins": { "thresholds": thresholds }
        });
        parse_value(spec, &[data]).map_err(|e| e.to_string())
    }

    #[test]
    fn more_than_1001_thresholds_are_rejected() {
        let t: Vec<f64> = (0..1002).map(f64::from).collect();
        assert_eq!(
            parse(t).unwrap_err(),
            "bins.thresholds: must have at most 1001 values"
        );
    }

    #[test]
    fn exactly_1001_thresholds_give_1000_bins_without_a_warning() {
        let t: Vec<f64> = (0..1001).map(f64::from).collect();
        let spec = parse(t).unwrap();
        let b = bin(&[0.5, 999.5], spec.bins.as_ref());
        assert_eq!(b.counts.len(), 1000);
        assert_eq!(b.total, 2);
        assert!(b.warnings.is_empty());
    }

    #[test]
    fn wart_12_errors_win_over_the_cap() {
        let t: Vec<f64> = (0..1002).map(|k| f64::from(1002 - k)).collect();
        assert_eq!(
            parse(t).unwrap_err(),
            "bins.thresholds: must be finite and strictly increasing"
        );
    }
}
