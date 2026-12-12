//! Column storage for a [`DataSet`](super::DataSet).

/// One named column of data.
#[derive(Debug, Clone, PartialEq)]
pub enum Column {
    /// Numbers; null/undefined arrive as `NaN`.
    F64(Vec<f64>),
    /// Epoch milliseconds (UTC instant); invalid dates are `NaN`.
    Time(Vec<f64>),
    /// Strings; null/undefined arrive as `None`.
    Str(Vec<Option<String>>),
}

/// The kind of a [`Column`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnKind {
    /// Numbers.
    F64,
    /// Epoch-millisecond times.
    Time,
    /// Strings.
    Str,
}

impl Column {
    /// Number of rows, counting `NaN` and `None` entries.
    pub fn len(&self) -> usize {
        match self {
            Column::F64(v) | Column::Time(v) => v.len(),
            Column::Str(v) => v.len(),
        }
    }

    /// True when the column has no rows.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The kind of values stored.
    pub fn kind(&self) -> ColumnKind {
        match self {
            Column::F64(_) => ColumnKind::F64,
            Column::Time(_) => ColumnKind::Time,
            Column::Str(_) => ColumnKind::Str,
        }
    }
}
