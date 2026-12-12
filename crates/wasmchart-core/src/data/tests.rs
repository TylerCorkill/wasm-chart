use super::*;
use crate::error::SpecError;

fn f(n: usize) -> Column {
    Column::F64(vec![1.0; n])
}
fn t(n: usize) -> Column {
    Column::Time(vec![0.0; n])
}
fn s(n: usize) -> Column {
    Column::Str(vec![Some("a".into()); n])
}
fn cols(v: Vec<(&str, Column)>) -> Vec<(String, Column)> {
    v.into_iter().map(|(n, c)| (n.to_string(), c)).collect()
}

#[test]
fn equal_lengths_ok() {
    let d = DataSet::from_columns("d", cols(vec![("t", t(3)), ("v", f(3)), ("l", s(3))])).unwrap();
    assert_eq!(d.len(), 3);
    assert_eq!(d.names().collect::<Vec<_>>(), ["t", "v", "l"]);
    assert_eq!(d.get("v").unwrap().kind(), ColumnKind::F64);
    assert_eq!(d.get("t").unwrap().kind(), ColumnKind::Time);
    assert_eq!(d.get("l").unwrap().kind(), ColumnKind::Str);
    assert!(d.get("V").is_none());
}

#[test]
fn mismatch_message_is_exact() {
    let e = DataSet::from_columns("series[1].data", cols(vec![("t", f(100)), ("ms", f(99))]))
        .unwrap_err();
    assert_eq!(e.to_string(), "series[1].data.ms: length 99, expected 100");
    assert_eq!(e.path, "series[1].data.ms");
    assert_eq!(e.message, "length 99, expected 100");
}

#[test]
fn mismatch_for_each_kind() {
    for bad in [f(1), t(1), s(1)] {
        let e = DataSet::from_columns("p", cols(vec![("a", f(2)), ("b", bad)])).unwrap_err();
        assert_eq!(e.to_string(), "p.b: length 1, expected 2");
    }
}

#[test]
fn first_offending_column_reported() {
    let e =
        DataSet::from_columns("p", cols(vec![("a", f(5)), ("b", f(4)), ("c", f(3))])).unwrap_err();
    assert_eq!(e.to_string(), "p.b: length 4, expected 5");
}

#[test]
fn duplicate_name() {
    let e = DataSet::from_columns("p", cols(vec![("a", f(1)), ("a", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), "p.a: duplicate column");
    // case-sensitive
    assert!(DataSet::from_columns("p", cols(vec![("a", f(1)), ("A", f(1))])).is_ok());
}

#[test]
fn empty_name() {
    let e = DataSet::from_columns("p", cols(vec![("", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), "p: empty column name");
    let e = DataSet::from_columns("", cols(vec![("", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), ": empty column name");
}

#[test]
fn check_order_name_before_length() {
    let e = DataSet::from_columns("p", cols(vec![("a", f(2)), ("", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), "p: empty column name");
    let e = DataSet::from_columns("p", cols(vec![("a", f(2)), ("a", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), "p.a: duplicate column");
}

#[test]
fn empty_path_has_no_leading_dot() {
    let e = DataSet::from_columns("", cols(vec![("a", f(2)), ("b", f(1))])).unwrap_err();
    assert_eq!(e.to_string(), "b: length 1, expected 2");
}

#[test]
fn zero_rows() {
    let d = DataSet::from_columns("p", cols(vec![("a", f(0)), ("b", s(0))])).unwrap();
    assert_eq!(d.len(), 0);
    assert_eq!(d.names().count(), 2);
}

#[test]
fn zero_columns() {
    let d = DataSet::from_columns("p", vec![]).unwrap();
    assert_eq!(d.len(), 0);
    assert_eq!(d.names().count(), 0);
    assert_eq!(DataSet::empty(), DataSet::from_columns("", vec![]).unwrap());
}

#[test]
fn non_finite_preserved() {
    let vals = vec![f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 1.5];
    let d = DataSet::from_columns(
        "p",
        cols(vec![
            ("a", Column::F64(vals.clone())),
            ("b", Column::Time(vals)),
        ]),
    )
    .unwrap();
    for name in ["a", "b"] {
        let v = d.f64(name).unwrap();
        assert!(v[0].is_nan());
        assert_eq!(v[1].to_bits(), f64::INFINITY.to_bits());
        assert_eq!(v[2].to_bits(), f64::NEG_INFINITY.to_bits());
        assert_eq!(v[3], 1.5);
    }
}

#[test]
fn f64_accessor() {
    let d = DataSet::from_columns("p", cols(vec![("a", f(2)), ("t", t(2)), ("s", s(2))])).unwrap();
    assert_eq!(d.f64("a").unwrap().len(), 2);
    assert_eq!(d.f64("t").unwrap().len(), 2);
    assert!(d.f64("s").is_none());
    assert!(d.f64("missing").is_none());
}

#[test]
fn str_column_counts_none() {
    let c = Column::Str(vec![None, Some("x".into())]);
    assert_eq!(c.len(), 2);
}

#[test]
fn spec_error_display() {
    let e = SpecError::new("a.b", "bad");
    assert_eq!(e.to_string(), "a.b: bad");
    assert_eq!(SpecError::new("", "bad").to_string(), ": bad");
    let _: &dyn std::error::Error = &e;
}
