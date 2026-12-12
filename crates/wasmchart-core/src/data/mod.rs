//! DataSet and column types.

pub mod column;

pub use column::{Column, ColumnKind};

use crate::error::SpecError;

/// A set of equally long, uniquely named columns, in insertion order.
///
/// `NaN`, `+Inf` and `-Inf` are stored as given; transforms decide what they mean.
#[derive(Debug, Clone, PartialEq)]
pub struct DataSet {
    len: usize,
    columns: Vec<(String, Column)>,
}

impl DataSet {
    /// A dataset with no columns and no rows. Equals `from_columns("", vec![])`.
    pub fn empty() -> DataSet {
        DataSet {
            len: 0,
            columns: Vec::new(),
        }
    }

    /// Builds a dataset, moving the columns in.
    ///
    /// Every column must have the length of the first. `path` prefixes error paths
    /// verbatim (`"<path>.<name>"`, or just `"<name>"` when `path` is empty).
    /// Per column, in order: empty name, duplicate name, then length; the first failure wins.
    pub fn from_columns(path: &str, cols: Vec<(String, Column)>) -> Result<DataSet, SpecError> {
        let at = |name: &str| {
            if path.is_empty() {
                name.to_string()
            } else {
                format!("{path}.{name}")
            }
        };
        let len = cols.first().map_or(0, |(_, c)| c.len());
        for (i, (name, col)) in cols.iter().enumerate() {
            if name.is_empty() {
                return Err(SpecError::new(path, "empty column name"));
            }
            if cols[..i].iter().any(|(n, _)| n == name) {
                return Err(SpecError::new(at(name), "duplicate column"));
            }
            if col.len() != len {
                return Err(SpecError::new(
                    at(name),
                    format!("length {}, expected {}", col.len(), len),
                ));
            }
        }
        Ok(DataSet { len, columns: cols })
    }

    /// Number of rows (0 with no columns).
    pub fn len(&self) -> usize {
        self.len
    }

    /// True when there are no rows.
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Column names in insertion order.
    pub fn names(&self) -> impl Iterator<Item = &str> + '_ {
        self.columns.iter().map(|(n, _)| n.as_str())
    }

    /// The column called `name` (exact, case-sensitive).
    pub fn get(&self, name: &str) -> Option<&Column> {
        self.columns.iter().find(|(n, _)| n == name).map(|(_, c)| c)
    }

    /// The values of an `F64` or `Time` column; `None` for `Str` or a missing name.
    pub fn f64(&self, name: &str) -> Option<&[f64]> {
        match self.get(name)? {
            Column::F64(v) | Column::Time(v) => Some(v),
            Column::Str(_) => None,
        }
    }
}

#[cfg(test)]
mod tests;
