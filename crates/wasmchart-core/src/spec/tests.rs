use serde_json::{Value, json};

use super::*;
use crate::data::{Column, DataSet};
use crate::scene::Color;

fn ds(cols: Vec<(&str, Column)>) -> DataSet {
    let cols = cols.into_iter().map(|(n, c)| (n.to_string(), c)).collect();
    DataSet::from_columns("data", cols).unwrap()
}

/// `t` Time and `ms` F64, empty.
fn line_data() -> DataSet {
    ds(vec![
        ("t", Column::Time(vec![])),
        ("ms", Column::F64(vec![])),
    ])
}

fn line_example() -> Value {
    json!({
        "type": "line", "title": "p95 latency",
        "x": { "field": "t", "scale": "time" },
        "y": { "field": "ms", "label": "ms", "zero": true },
        "series": [
            { "id": "api", "name": "API", "data": { "$data": 0 } },
            { "id": "db", "name": "DB", "data": { "$data": 1 } }
        ],
        "curve": "monotone"
    })
}

fn hist_example() -> Value {
    json!({
        "type": "histogram", "data": { "$data": 0 }, "bins": { "method": "freedman-diaconis" },
        "x": { "label": "Response time (ms)" }, "y": { "label": "Requests", "normalize": "count" }
    })
}

fn values_data() -> DataSet {
    ds(vec![("values", Column::F64(vec![]))])
}

/// Parses a line spec with two `t`/`ms` datasets.
fn line(v: Value) -> Result<LineSpec, String> {
    line_with(v, &[line_data(), line_data()])
}

fn line_with(v: Value, data: &[DataSet]) -> Result<LineSpec, String> {
    parse_value(v, data).map_err(|e| e.to_string())
}

fn hist(v: Value) -> Result<HistogramSpec, String> {
    parse_value(v, &[values_data()]).map_err(|e| e.to_string())
}

/// The example with `edit` applied to it.
fn with(mut base: Value, edit: impl FnOnce(&mut Value)) -> Value {
    edit(&mut base);
    base
}

#[track_caller]
fn line_err(v: Value, want: &str) {
    assert_eq!(line(v).unwrap_err(), want);
}

#[track_caller]
fn hist_err(v: Value, want: &str) {
    assert_eq!(hist(v).unwrap_err(), want);
}

// --- examples and defaults ---

#[test]
fn plan_examples_parse() {
    let l = line(line_example()).unwrap();
    assert_eq!(l.series.len(), 2);
    assert_eq!(l.series[1].data.index, 1);
    assert_eq!(l.curve, Some(CurveKind::Monotone));
    assert_eq!(l.y.zero, Some(true));
    let h = hist(hist_example()).unwrap();
    assert_eq!(
        h.bins,
        Some(BinsSpec::Method {
            method: BinMethod::FreedmanDiaconis
        })
    );
    assert_eq!(h.y.unwrap().normalize, Some(Normalize::Count));
}

#[test]
fn chart_spec_tags_on_type() {
    let c: ChartSpec = serde_json::from_value(line_example()).unwrap();
    assert!(matches!(c, ChartSpec::Line(_)));
    let c: ChartSpec = serde_json::from_value(hist_example()).unwrap();
    assert!(matches!(c, ChartSpec::Histogram(_)));
    let e = serde_json::from_value::<ChartSpec>(json!({ "type": "pie" })).unwrap_err();
    assert!(e.to_string().starts_with("unknown variant `pie`"));
}

#[test]
fn common_fields_and_defaults() {
    let v = with(line_example(), |v| {
        v["theme"] = json!("dark");
        v["y"]["grid"] = json!(false);
        v["tooltip"] = json!(false);
        v["ariaLabel"] = json!("Latency");
    });
    let l = line(v).unwrap();
    assert_eq!(l.common.theme(), ThemeName::Dark);
    assert_eq!(l.y.grid, Some(false));
    assert!(!l.common.tooltip());
    assert_eq!(l.common.aria_label(), Some("Latency"));

    let l = line(line_example()).unwrap();
    assert!(l.common.tooltip());
    assert_eq!(l.common.tooltip, None);
    assert_eq!(l.common.aria_label(), None);
    assert_eq!(l.common.theme(), ThemeName::Light);
}

#[test]
fn empty_aria_label_is_allowed() {
    let l = line(with(line_example(), |v| v["ariaLabel"] = json!(""))).unwrap();
    assert_eq!(l.common.aria_label(), Some(""));
}

#[test]
fn legend_and_markers_accepted() {
    let v = with(line_example(), |v| {
        v["legend"] = json!(true);
        v["markers"] = json!(false);
        v["series"][0]["markers"] = json!(true);
        v["series"][0]["color"] = json!("#E69F00");
    });
    let l = line(v).unwrap();
    assert_eq!(l.legend, Some(true));
    assert_eq!(l.markers, Some(false));
    assert_eq!(l.series[0].markers, Some(true));
    assert_eq!(l.series[0].color(), Some(Color::rgb(0xE6, 0x9F, 0x00)));
}

#[test]
fn empty_series_is_valid() {
    let l = line(with(line_example(), |v| v["series"] = json!([]))).unwrap();
    assert!(l.series.is_empty());
}

#[test]
fn hex_colours() {
    let c = |s: &str| {
        SeriesSpec {
            id: "a".into(),
            name: None,
            data: DataSlot { index: 0 },
            color: Some(s.into()),
            markers: None,
        }
        .color()
    };
    assert_eq!(c("#fa0"), Some(Color::rgb(0xff, 0xaa, 0x00)));
    assert_eq!(c("#0072B2"), Some(Color::rgb(0, 0x72, 0xb2)));
    assert_eq!(
        c("#0072b280"),
        Some(Color {
            r: 0,
            g: 0x72,
            b: 0xb2,
            a: 0x80
        })
    );
    for bad in [
        "orange", "#12", "#12345", "#1234567", "0072B2", "#gg0000", "#é12", "",
    ] {
        assert_eq!(c(bad), None, "{bad}");
    }
}

// --- serde-level errors ---

#[test]
fn wrong_type_names_the_path() {
    line_err(
        with(line_example(), |v| v["tooltip"] = json!("no")),
        "tooltip: invalid type: string \"no\", expected a boolean",
    );
    line_err(
        with(line_example(), |v| v["x"]["scale"] = json!("logg")),
        "x.scale: unknown variant `logg`, expected one of `linear`, `log`, `time`",
    );
    line_err(
        with(line_example(), |v| v["series"][1]["id"] = json!(5)),
        "series[1].id: invalid type: integer `5`, expected a string",
    );
}

#[test]
fn unknown_top_level_key() {
    line_err(
        with(line_example(), |v| v["titel"] = json!("x")),
        "titel: unknown field \"titel\"",
    );
    hist_err(
        with(hist_example(), |v| v["series"] = json!([])),
        "series: unknown field \"series\"",
    );
}

#[test]
fn unknown_nested_key() {
    line_err(
        with(line_example(), |v| v["x"]["labell"] = json!("x")),
        "x.labell: unknown field \"labell\"",
    );
    line_err(
        with(line_example(), |v| v["series"][1]["colour"] = json!("x")),
        "series[1].colour: unknown field \"colour\"",
    );
}

#[test]
fn missing_required_fields() {
    line_err(
        with(line_example(), |v| {
            v.as_object_mut().unwrap().remove("x");
        }),
        "x: required",
    );
    line_err(
        with(line_example(), |v| {
            v.as_object_mut().unwrap().remove("y");
        }),
        "y: required",
    );
    line_err(
        with(line_example(), |v| {
            v.as_object_mut().unwrap().remove("series");
        }),
        "series: required",
    );
    line_err(
        with(line_example(), |v| {
            v["series"][0].as_object_mut().unwrap().remove("id");
        }),
        "series[0].id: required",
    );
    line_err(
        with(line_example(), |v| {
            v["series"][0].as_object_mut().unwrap().remove("data");
        }),
        "series[0].data: required",
    );
    hist_err(
        with(hist_example(), |v| {
            v.as_object_mut().unwrap().remove("data");
        }),
        "data: required",
    );
}

// --- line validation ---

#[test]
fn line_field_required() {
    line_err(
        with(line_example(), |v| {
            v["x"].as_object_mut().unwrap().remove("field");
        }),
        "x.field: required",
    );
    line_err(
        with(line_example(), |v| {
            v["y"].as_object_mut().unwrap().remove("field");
        }),
        "y.field: required",
    );
    // Still required with no series.
    line_err(
        with(line_example(), |v| {
            v["series"] = json!([]);
            v["y"].as_object_mut().unwrap().remove("field");
        }),
        "y.field: required",
    );
}

#[test]
fn line_y_time_scale() {
    line_err(
        with(line_example(), |v| v["y"]["scale"] = json!("time")),
        "y.scale: time scale is only supported on x",
    );
}

#[test]
fn line_utc_rules() {
    let utc = |v: &mut Value| v["x"]["utc"] = json!(true);
    // explicit time scale
    line(with(line_example(), utc)).unwrap();
    // explicit linear or log
    for scale in ["linear", "log"] {
        line_err(
            with(line_example(), |v| {
                utc(v);
                v["x"]["scale"] = json!(scale);
            }),
            "x.utc: only valid with scale \"time\"",
        );
    }
    // scale omitted: allowed when every x column is a Time column
    line(with(line_example(), |v| {
        utc(v);
        v["x"].as_object_mut().unwrap().remove("scale");
    }))
    .unwrap();
    // scale omitted, no series
    line(with(line_example(), |v| {
        utc(v);
        v["x"].as_object_mut().unwrap().remove("scale");
        v["series"] = json!([]);
    }))
    .unwrap();
    // scale omitted, an x column is not a time column
    let numeric_x = ds(vec![
        ("t", Column::F64(vec![])),
        ("ms", Column::F64(vec![])),
    ]);
    let e = line_with(
        with(line_example(), |v| {
            utc(v);
            v["x"].as_object_mut().unwrap().remove("scale");
        }),
        &[line_data(), numeric_x],
    );
    assert_eq!(e.unwrap_err(), "x.utc: only valid with scale \"time\"");
    // a missing column counts as not time, and the utc error comes first
    let no_t = ds(vec![("ms", Column::F64(vec![]))]);
    let e = line_with(
        with(line_example(), |v| {
            utc(v);
            v["x"].as_object_mut().unwrap().remove("scale");
        }),
        &[line_data(), no_t],
    );
    assert_eq!(e.unwrap_err(), "x.utc: only valid with scale \"time\"");
    // utc: false is not a violation
    line(with(line_example(), |v| {
        v["x"]["utc"] = json!(false);
        v["x"]["scale"] = json!("linear");
    }))
    .unwrap();
    // y: always needs an explicit time scale
    line_err(
        with(line_example(), |v| v["y"]["utc"] = json!(true)),
        "y.utc: only valid with scale \"time\"",
    );
}

#[test]
fn line_duplicate_series_id() {
    line_err(
        with(line_example(), |v| {
            v["series"]
                .as_array_mut()
                .unwrap()
                .push(json!({ "id": "api", "data": { "$data": 0 } }));
        }),
        "series[2].id: duplicate id \"api\"",
    );
}

#[test]
fn line_missing_column() {
    let no_ms = ds(vec![("t", Column::Time(vec![]))]);
    let e = line_with(line_example(), &[line_data(), no_ms]).unwrap_err();
    assert_eq!(e, "series[1].data: missing column \"ms\"");
    let no_t = ds(vec![("ms", Column::F64(vec![]))]);
    let e = line_with(line_example(), &[no_t, line_data()]).unwrap_err();
    assert_eq!(e, "series[0].data: missing column \"t\"");
}

#[test]
fn line_string_column() {
    let str_ms = ds(vec![
        ("t", Column::Time(vec![])),
        ("ms", Column::Str(vec![])),
    ]);
    let e = line_with(line_example(), &[line_data(), str_ms]).unwrap_err();
    assert_eq!(e, "series[1].data.ms: expected a number or time column");
    let str_t = ds(vec![
        ("t", Column::Str(vec![])),
        ("ms", Column::F64(vec![])),
    ]);
    let e = line_with(line_example(), &[str_t, line_data()]).unwrap_err();
    assert_eq!(e, "series[0].data.t: expected a number or time column");
}

#[test]
fn line_internal_slot_missing() {
    let e = line_with(
        with(line_example(), |v| {
            v["series"][1]["data"] = json!({ "$data": 5 })
        }),
        &[line_data(), line_data()],
    );
    assert_eq!(
        e.unwrap_err(),
        "series[1].data: internal data slot 5 missing"
    );
}

#[test]
fn line_shared_data_index() {
    line(with(line_example(), |v| {
        v["series"][1]["data"] = json!({ "$data": 0 })
    }))
    .unwrap();
}

#[test]
fn line_normalize_rejected() {
    line_err(
        with(line_example(), |v| v["y"]["normalize"] = json!("count")),
        "y.normalize: only valid for histograms",
    );
    line_err(
        with(line_example(), |v| v["x"]["normalize"] = json!("count")),
        "x.normalize: only valid for histograms",
    );
}

#[test]
fn line_bad_colour() {
    line_err(
        with(line_example(), |v| {
            v["series"][0]["color"] = json!("orange")
        }),
        "series[0].color: expected a hex colour like \"#0072B2\"",
    );
}

#[test]
fn line_unlisted_values_are_accepted() {
    line(with(line_example(), |v| {
        // An empty series id is rejected by WART-29's rule (charts::line_validate).
        v["series"][0]["name"] = json!("");
        v["x"]["field"] = json!("t");
        v["title"] = json!("");
        v["y"]["label"] = json!("");
    }))
    .unwrap();
}

#[test]
fn line_type_value_is_not_checked() {
    line(with(line_example(), |v| v["type"] = json!("histogram"))).unwrap();
}

// --- multi-violation order ---

#[test]
fn line_axis_order() {
    // x.utc before the missing y.field.
    line_err(
        with(line_example(), |v| {
            v["x"]["utc"] = json!(true);
            v["x"]["scale"] = json!("linear");
            v["y"].as_object_mut().unwrap().remove("field");
        }),
        "x.utc: only valid with scale \"time\"",
    );
    // x.normalize before y.scale.
    line_err(
        with(line_example(), |v| {
            v["x"]["normalize"] = json!("count");
            v["y"]["scale"] = json!("time");
        }),
        "x.normalize: only valid for histograms",
    );
}

#[test]
fn line_series_order() {
    // both columns missing: x first
    let empty = ds(vec![]);
    let e = line_with(line_example(), &[empty.clone(), empty]).unwrap_err();
    assert_eq!(e, "series[0].data: missing column \"t\"");
    // x is a string column, y missing: kind error on x
    let str_x = ds(vec![("t", Column::Str(vec![]))]);
    let e = line_with(line_example(), &[str_x, line_data()]).unwrap_err();
    assert_eq!(e, "series[0].data.t: expected a number or time column");
    // id before columns, columns before colour
    let e = line_with(
        with(line_example(), |v| {
            v["series"][1]["id"] = json!("api");
            v["series"][1]["color"] = json!("x");
        }),
        &[line_data(), ds(vec![])],
    );
    assert_eq!(e.unwrap_err(), "series[1].id: duplicate id \"api\"");
    let e = line_with(
        with(line_example(), |v| v["series"][1]["color"] = json!("x")),
        &[line_data(), ds(vec![])],
    );
    assert_eq!(e.unwrap_err(), "series[1].data: missing column \"t\"");
}

// --- histogram ---

#[test]
fn histogram_data_rules() {
    let e = parse_value::<HistogramSpec>(hist_example(), &[ds(vec![("x", Column::F64(vec![]))])]);
    assert_eq!(
        e.unwrap_err().to_string(),
        "data: missing column \"values\""
    );
    let e =
        parse_value::<HistogramSpec>(hist_example(), &[ds(vec![("values", Column::Str(vec![]))])]);
    assert_eq!(
        e.unwrap_err().to_string(),
        "data.values: expected a number or time column"
    );
    // a Time column counts as numeric
    parse_value::<HistogramSpec>(
        hist_example(),
        &[ds(vec![("values", Column::Time(vec![]))])],
    )
    .unwrap();
    let e = parse_value::<HistogramSpec>(hist_example(), &[]);
    assert_eq!(
        e.unwrap_err().to_string(),
        "data: internal data slot 0 missing"
    );
    let v = with(hist_example(), |v| v["data"] = json!({ "$data": 5 }));
    assert_eq!(hist(v).unwrap_err(), "data: internal data slot 5 missing");
}

#[test]
fn histogram_axis_rules() {
    hist_err(
        with(hist_example(), |v| v["x"]["normalize"] = json!("count")),
        "x.normalize: only valid on y",
    );
    hist_err(
        with(hist_example(), |v| v["x"]["scale"] = json!("log")),
        "x.scale: histograms support only \"linear\"",
    );
    hist_err(
        with(hist_example(), |v| v["y"]["scale"] = json!("time")),
        "y.scale: histograms support only \"linear\"",
    );
    // utc, grid and field are accepted and ignored; linear is fine
    hist(with(hist_example(), |v| {
        v["x"]["utc"] = json!(true);
        v["x"]["grid"] = json!(false);
        v["x"]["field"] = json!("whatever");
        v["x"]["scale"] = json!("linear");
        v["y"]["utc"] = json!(true);
    }))
    .unwrap();
    // no axes at all
    hist(json!({ "data": { "$data": 0 } })).unwrap();
}

#[test]
fn histogram_bins_value_rules() {
    let bins = |b: Value| hist(with(hist_example(), |v| v["bins"] = b));
    assert_eq!(
        bins(json!({ "count": 0 })).unwrap_err(),
        "bins.count: must be at least 1"
    );
    bins(json!({ "count": 1 })).unwrap();
    for w in [0, -1] {
        assert_eq!(
            bins(json!({ "width": w })).unwrap_err(),
            "bins.width: must be finite and greater than 0"
        );
    }
    bins(json!({ "width": 0.5 })).unwrap();
    assert_eq!(
        bins(json!({ "thresholds": [1] })).unwrap_err(),
        "bins.thresholds: needs at least 2 values"
    );
    assert_eq!(
        bins(json!({ "thresholds": [] })).unwrap_err(),
        "bins.thresholds: needs at least 2 values"
    );
    for t in [json!([1, 1]), json!([2, 1]), json!([1, 3, 2])] {
        assert_eq!(
            bins(json!({ "thresholds": t })).unwrap_err(),
            "bins.thresholds: must be finite and strictly increasing"
        );
    }
    bins(json!({ "thresholds": [0, 1, 2.5] })).unwrap();
    for m in ["sturges", "scott", "freedman-diaconis"] {
        bins(json!({ "method": m })).unwrap();
    }
}

#[test]
fn histogram_bins_parse_errors_in_order() {
    let bins = |b: Value| hist(with(hist_example(), |v| v["bins"] = b)).unwrap_err();
    // null is omitted
    assert!(
        hist(with(hist_example(), |v| v["bins"] = Value::Null))
            .unwrap()
            .bins
            .is_none()
    );
    // not an object
    assert_eq!(
        bins(json!("x")),
        "bins: invalid type: string \"x\", expected a bins object"
    );
    assert_eq!(
        bins(json!([1])),
        "bins: invalid type: sequence, expected a bins object"
    );
    // unknown keys, in document order, before the exactly-one check
    assert_eq!(
        bins(json!({ "zz": 1, "aa": 2 })),
        "bins: unknown field \"zz\""
    );
    assert_eq!(
        bins(json!({ "count": 1, "width": 2, "extra": 3 })),
        "bins: unknown field \"extra\""
    );
    // exactly one
    let one = "bins: expected one of method, count, width or thresholds";
    assert_eq!(bins(json!({})), one);
    assert_eq!(bins(json!({ "count": 3, "width": 2 })), one);
    // per-key type errors
    assert_eq!(
        bins(json!({ "count": 1.5 })),
        "bins.count: invalid type: floating point `1.5`, expected u32"
    );
    assert_eq!(
        bins(json!({ "count": -1 })),
        "bins.count: invalid value: integer `-1`, expected u32"
    );
    assert_eq!(
        bins(json!({ "method": "nope" })),
        "bins.method: unknown variant `nope`, expected one of `sturges`, `scott`, `freedman-diaconis`"
    );
    assert_eq!(
        bins(json!({ "width": null })),
        "bins.width: invalid type: null, expected f64"
    );
    assert_eq!(
        bins(json!({ "thresholds": [1, null] })),
        "bins.thresholds[1]: invalid type: null, expected f64"
    );
    assert_eq!(
        bins(json!({ "thresholds": "x" })),
        "bins.thresholds: invalid type: string \"x\", expected a sequence"
    );
}

#[test]
fn histogram_order() {
    // data before bins
    let e = parse_value::<HistogramSpec>(
        with(hist_example(), |v| v["bins"] = json!({ "count": 0 })),
        &[ds(vec![])],
    );
    assert_eq!(
        e.unwrap_err().to_string(),
        "data: missing column \"values\""
    );
    // bins before x
    hist_err(
        with(hist_example(), |v| {
            v["bins"] = json!({ "count": 0 });
            v["x"]["normalize"] = json!("count");
        }),
        "bins.count: must be at least 1",
    );
    // x.normalize before x.scale before y.scale
    hist_err(
        with(hist_example(), |v| {
            v["x"]["normalize"] = json!("count");
            v["x"]["scale"] = json!("log");
        }),
        "x.normalize: only valid on y",
    );
    hist_err(
        with(hist_example(), |v| {
            v["x"]["scale"] = json!("log");
            v["y"]["scale"] = json!("log");
        }),
        "x.scale: histograms support only \"linear\"",
    );
}

#[test]
fn raw_structs_match_the_specs() {
    // Every field set, serialised with the public shape, must come back identical.
    let l = line(with(line_example(), |v| {
        v["theme"] = json!("dark");
        v["tooltip"] = json!(false);
        v["ariaLabel"] = json!("a");
        v["legend"] = json!(true);
        v["markers"] = json!(true);
    }))
    .unwrap();
    let back: LineSpec = serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
    assert_eq!(back, l);
    let h = hist(with(hist_example(), |v| {
        v["title"] = json!("t");
        v["theme"] = json!("dark");
        v["tooltip"] = json!(false);
        v["ariaLabel"] = json!("a");
    }))
    .unwrap();
    let back: HistogramSpec = serde_json::from_value(serde_json::to_value(&h).unwrap()).unwrap();
    assert_eq!(back, h);
    assert_eq!(serde_json::to_value(&h).unwrap()["ariaLabel"], "a");
}

// --- type emission helper ---

#[test]
fn all_specs_is_chart_spec() {
    let _: AllSpecs = ChartSpec::Histogram(hist(hist_example()).unwrap());
}
