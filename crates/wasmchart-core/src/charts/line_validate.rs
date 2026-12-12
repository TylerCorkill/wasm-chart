//! The line rules unique to WART-29. WART-12's `Validate for LineSpec` calls
//! [`validate_line`] last, so every WART-12 error wins and the columns are known to exist.

use crate::data::{ColumnKind, DataSet};
use crate::error::SpecError;
use crate::spec::LineSpec;

/// Empty ids first (all series), then mixed x column kinds without an explicit `x.scale`.
pub(crate) fn validate_line(spec: &LineSpec, data: &[DataSet]) -> Result<(), SpecError> {
    for (i, s) in spec.series.iter().enumerate() {
        if s.id.is_empty() {
            return Err(SpecError::new(
                format!("series[{i}].id"),
                "must not be empty",
            ));
        }
    }
    if spec.x.scale.is_none() && !spec.series.is_empty() {
        let field = spec.x.field.as_deref().unwrap_or_default();
        let kind = |i: usize| -> Option<ColumnKind> {
            data.get(spec.series[i].data.index as usize)?
                .get(field)
                .map(|c| c.kind())
        };
        let first = kind(0);
        for i in 1..spec.series.len() {
            if kind(i) != first {
                return Err(SpecError::new(
                    format!("series[{i}].data.{field}"),
                    "column type differs from series[0]; set x.scale",
                ));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use crate::data::{Column, DataSet};
    use crate::spec::{LineSpec, parse_value};

    fn ds(x: Column) -> DataSet {
        DataSet::from_columns(
            "d",
            vec![("t".to_string(), x), ("y".to_string(), Column::F64(vec![]))],
        )
        .unwrap()
    }

    fn spec(ids: [&str; 2], x_extra: Value) -> Value {
        let mut x = json!({ "field": "t" });
        if let Value::Object(m) = x_extra {
            x.as_object_mut().unwrap().extend(m);
        }
        json!({
            "type": "line", "x": x, "y": { "field": "y" },
            "series": [
                { "id": ids[0], "data": { "$data": 0 } },
                { "id": ids[1], "data": { "$data": 1 } }
            ]
        })
    }

    fn run(v: Value, data: &[DataSet]) -> Result<(), String> {
        parse_value::<LineSpec>(v, data)
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[test]
    fn rules() {
        let mixed = [ds(Column::Time(vec![])), ds(Column::F64(vec![]))];
        let same = [ds(Column::Time(vec![])), ds(Column::Time(vec![]))];
        type Case<'a> = (&'a str, Value, &'a [DataSet], Result<(), &'a str>);
        let cases: Vec<Case> = vec![
            ("ok", spec(["a", "b"], json!({})), &same, Ok(())),
            (
                "empty id",
                spec(["a", ""], json!({})),
                &same,
                Err("series[1].id: must not be empty"),
            ),
            (
                "empty id before mixed kinds",
                spec(["", "b"], json!({})),
                &mixed,
                Err("series[0].id: must not be empty"),
            ),
            (
                "mixed kinds",
                spec(["a", "b"], json!({})),
                &mixed,
                Err("series[1].data.t: column type differs from series[0]; set x.scale"),
            ),
            (
                "mixed kinds with explicit scale",
                spec(["a", "b"], json!({ "scale": "linear" })),
                &mixed,
                Ok(()),
            ),
        ];
        for (name, v, data, want) in cases {
            assert_eq!(run(v, data), want.map_err(String::from), "{name}");
        }
    }

    #[test]
    fn wart12_errors_win() {
        let data = [ds(Column::Time(vec![])), ds(Column::Time(vec![]))];
        assert_eq!(
            run(spec(["", ""], json!({})), &data).unwrap_err(),
            "series[1].id: duplicate id \"\""
        );
    }
}
