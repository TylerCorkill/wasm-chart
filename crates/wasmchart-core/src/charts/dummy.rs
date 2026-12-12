//! The test chart (WART-28): one rect over the plot, to exercise the registry and the build
//! pipeline end to end. Only built for tests and with feature `fixtures`; never in a release.

use serde::Deserialize;

use super::{
    AxesOptions, AxisOptions, ChartError, ChartKind, ChartWarning, Domains, MarkCtx, Transformed,
};
use crate::data::DataSet;
use crate::error::SpecError;
use crate::scene::{Fill, Mark};
use crate::spec::{CommonSpec, ScaleKind, Validate};

/// The warning `Dummy` emits for `warn: true` (documented in `docs/warnings.md`).
pub const W000: &str = "W000";

/// Spec of the dummy chart: `{ "type": "dummy", "value": 1 }`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DummySpec {
    /// Always `"dummy"`.
    pub r#type: String,
    /// Both axes run from 0 to this.
    pub value: f64,
    /// Emit one `W000` warning.
    pub warn: Option<bool>,
    /// Title, theme and the other shared fields.
    #[serde(flatten)]
    pub common: CommonSpec,
}

impl Validate for DummySpec {
    const TOP_LEVEL_KEYS: &'static [&'static str] = &[
        "type",
        "value",
        "warn",
        "title",
        "theme",
        "tooltip",
        "ariaLabel",
    ];

    fn validate(&self, _data: &[DataSet]) -> Result<(), SpecError> {
        Ok(())
    }
}

/// The test chart.
pub struct Dummy;

impl ChartKind for Dummy {
    type Spec = DummySpec;
    type Derived = f64;

    fn common(spec: &DummySpec) -> &CommonSpec {
        &spec.common
    }

    fn axes(_: &DummySpec, _: &f64) -> AxesOptions {
        let axis = AxisOptions {
            scale: ScaleKind::Linear,
            utc: false,
            title: None,
            grid: None,
            tick_suffix: None,
        };
        AxesOptions {
            x: axis.clone(),
            y: axis,
        }
    }

    fn transform(spec: &DummySpec, _: &[DataSet]) -> Result<Transformed<f64>, ChartError> {
        let warnings = if spec.warn == Some(true) {
            vec![ChartWarning {
                code: W000,
                path: "warn".to_string(),
                message: "test warning".to_string(),
            }]
        } else {
            Vec::new()
        };
        Ok(Transformed {
            derived: spec.value,
            warnings,
        })
    }

    fn domains(_: &DummySpec, value: &f64) -> Domains {
        Domains::new(Some((0.0, *value)), Some((0.0, *value)))
    }

    fn marks(_: &DummySpec, _: &f64, cx: &MarkCtx) -> Vec<Mark> {
        vec![Mark::Rect {
            rect: cx.plot,
            fill: Fill {
                color: cx.theme.palette[0],
            },
            hit: None,
        }]
    }
}
