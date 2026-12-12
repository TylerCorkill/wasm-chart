use super::dummy::{Dummy, DummySpec};
use super::*;
use crate::scene::Mark;
use crate::text::FixedMetrics;

const SIZE: Size = Size { w: 640.0, h: 400.0 };

fn json(s: &str) -> serde_json::Value {
    serde_json::from_str(s).unwrap()
}

fn dummy(size: Size) -> Built<Dummy> {
    build::<Dummy>(
        json(r#"{"type":"dummy","value":1}"#),
        Vec::new(),
        size,
        &FixedMetrics,
    )
    .unwrap_or_else(|e| panic!("build failed: {e}"))
}

fn plot_rect(scene: &Scene) -> Rect {
    let rects: Vec<Rect> = scene
        .marks
        .iter()
        .filter_map(|m| match m {
            Mark::Rect { rect, .. } => Some(*rect),
            _ => None,
        })
        .collect();
    assert_eq!(rects.len(), 1, "one rect mark");
    rects[0]
}

#[test]
fn the_rect_is_the_plot() {
    let built = dummy(SIZE);
    assert_eq!(plot_rect(&built.scene), built.layout.plot);
    assert_eq!(built.scene.size, SIZE);
    assert_eq!(built.scene.background, Theme::light().background);
    assert!(built.warnings.is_empty());
}

#[test]
fn warn_true_gives_one_w000() {
    let built = build::<Dummy>(
        json(r#"{"type":"dummy","value":1,"warn":true}"#),
        Vec::new(),
        SIZE,
        &FixedMetrics,
    )
    .unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(
        built.warnings,
        vec![ChartWarning {
            code: "W000",
            path: "warn".to_string(),
            message: "test warning".to_string(),
        }]
    );
}

#[test]
fn dark_theme_background() {
    let built = build::<Dummy>(
        json(r#"{"type":"dummy","value":1,"theme":"dark"}"#),
        Vec::new(),
        SIZE,
        &FixedMetrics,
    )
    .unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(built.scene.background, Theme::dark().background);
}

#[test]
fn relayout_moves_the_rect_to_the_new_plot() {
    let mut built = dummy(SIZE);
    let before = built.layout.plot;
    let small = Size { w: 320.0, h: 200.0 };
    built.relayout(small, &FixedMetrics);
    assert_eq!(built.scene.size, small);
    assert_ne!(built.layout.plot, before);
    assert_eq!(plot_rect(&built.scene), built.layout.plot);
    assert!(built.layout.plot.w < before.w && built.layout.plot.h < before.h);
}

#[test]
fn a_bad_value_is_a_spec_error_at_value() {
    let Err(err) = build::<Dummy>(
        json(r#"{"type":"dummy","value":"x"}"#),
        Vec::new(),
        SIZE,
        &FixedMetrics,
    ) else {
        panic!("expected an error");
    };
    match err {
        ChartError::Spec(e) => assert_eq!(e.path, "value"),
        other => panic!("expected a spec error, got {other:?}"),
    }
}

#[test]
fn dummy_spec_parses_through_the_shared_parser() {
    let spec: DummySpec = parse_value(json(r#"{"type":"dummy","value":2.5}"#), &[]).unwrap();
    assert_eq!(spec.value, 2.5);
    assert_eq!(spec.common, CommonSpec::default());
}

/// A test chart whose domains and axes follow `value`: 0 = no domains, linear; 1 = no domains,
/// log y; 2 = `[0.3, 7.1]` not niced.
struct Probe;

impl ChartKind for Probe {
    type Spec = DummySpec;
    type Derived = u8;

    fn common(spec: &DummySpec) -> &CommonSpec {
        &spec.common
    }

    fn axes(_: &DummySpec, mode: &u8) -> AxesOptions {
        let axis = |scale| AxisOptions {
            scale,
            utc: false,
            title: None,
            grid: None,
            tick_suffix: None,
        };
        AxesOptions {
            x: axis(ScaleKind::Linear),
            y: axis(if *mode == 1 {
                ScaleKind::Log
            } else {
                ScaleKind::Linear
            }),
        }
    }

    fn transform(spec: &DummySpec, _: &[DataSet]) -> Result<Transformed<u8>, ChartError> {
        Ok(Transformed {
            derived: spec.value as u8,
            warnings: Vec::new(),
        })
    }

    fn domains(_: &DummySpec, mode: &u8) -> Domains {
        match mode {
            2 => Domains {
                x: Some((0.3, 7.1)),
                y: Some((0.3, 7.1)),
                nice_x: false,
                nice_y: false,
            },
            _ => Domains::new(None, None),
        }
    }

    fn marks(_: &DummySpec, _: &u8, _: &MarkCtx) -> Vec<Mark> {
        Vec::new()
    }
}

fn probe(mode: u8) -> Built<Probe> {
    build::<Probe>(
        json(&format!(r#"{{"type":"probe","value":{mode}}}"#)),
        Vec::new(),
        SIZE,
        &FixedMetrics,
    )
    .unwrap_or_else(|e| panic!("{e}"))
}

#[test]
fn missing_domains_fall_back_to_zero_one() {
    let built = probe(0);
    assert_eq!(built.x.domain(), [0.0, 1.0]);
    assert_eq!(built.y.domain(), [0.0, 1.0]);
}

#[test]
fn a_log_axis_falls_back_to_one_ten() {
    let built = probe(1);
    assert_eq!(built.x.domain(), [0.0, 1.0]);
    assert_eq!(built.y.domain(), [1.0, 10.0]);
}

#[test]
fn nice_false_keeps_the_domain_exactly() {
    let built = probe(2);
    assert_eq!(built.x.domain(), [0.3, 7.1]);
    assert_eq!(built.y.domain(), [0.3, 7.1]);
}

#[test]
fn nice_true_widens_the_domain_to_tick_boundaries() {
    let built = dummy(SIZE);
    // [0, 1] is already on tick boundaries; a wider non-tick bound is extended.
    assert_eq!(built.x.domain(), [0.0, 1.0]);
    let wide = build::<Dummy>(
        json(r#"{"type":"dummy","value":7.1}"#),
        Vec::new(),
        SIZE,
        &FixedMetrics,
    )
    .unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(wide.x.domain()[0], 0.0);
    assert!(wide.x.domain()[1] > 7.1);
}

#[test]
fn a_time_axis_builds_in_utc_and_in_a_supplied_zone() {
    // Not a chart: only checks `make_scale` accepts the time kind with both zones.
    let opts = |utc| AxisOptions {
        scale: ScaleKind::Time,
        utc,
        title: None,
        grid: None,
        tick_suffix: None,
    };
    let domain = [1_767_225_600_000.0, 1_767_312_000_000.0];
    let utc = make_scale(&opts(true), |_| 3_600_000.0, domain, [0.0, 100.0], Some(4)).unwrap();
    let local = make_scale(&opts(false), |_| 3_600_000.0, domain, [0.0, 100.0], Some(4)).unwrap();
    assert_ne!(
        utc.ticks(4).iter().map(|t| t.value).collect::<Vec<_>>(),
        local.ticks(4).iter().map(|t| t.value).collect::<Vec<_>>()
    );
}
