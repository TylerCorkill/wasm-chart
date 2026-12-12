//! The `Validate` trait, path-aware parsing and shared validation helpers.

use serde::de::DeserializeOwned;
use serde_json::Value;
use serde_path_to_error::Segment;

use super::common::DataSlot;
use crate::data::{Column, DataSet};
use crate::error::SpecError;

/// Checks a deserialised spec against the data it refers to.
///
/// Returns the **first** error in document order; rules run in the order the spec ticket lists them.
pub trait Validate {
    /// The keys a spec of this type may have at the top level, including `type`. Checked on the
    /// raw JSON before typed parsing, because `deny_unknown_fields` does not work with `flatten`.
    const TOP_LEVEL_KEYS: &'static [&'static str];

    /// Checks the spec; `data` holds the datasets its `DataSlot`s index into.
    fn validate(&self, data: &[DataSet]) -> Result<(), SpecError>;
}

/// Parses and validates a spec from JSON.
///
/// Order: unknown top-level keys (`<key>: unknown field "<key>"`), typed deserialisation (serde's
/// path and message), then [`Validate::validate`].
pub fn parse_value<T: DeserializeOwned + Validate>(
    value: Value,
    data: &[DataSet],
) -> Result<T, SpecError> {
    if let Value::Object(map) = &value
        && let Some(key) = map
            .keys()
            .find(|k| !T::TOP_LEVEL_KEYS.contains(&k.as_str()))
    {
        return Err(SpecError::new(key, unknown_field(key)));
    }
    let spec: T = serde_path_to_error::deserialize(value).map_err(convert_error)?;
    spec.validate(data)?;
    Ok(spec)
}

fn unknown_field(name: &str) -> String {
    format!("unknown field \"{name}\"")
}

/// Marks a message from a hand-written `Deserialize` that carries a sub-path:
/// `\u{1}<suffix>\u{1}<message>`. [`convert_error`] appends the suffix to the error's path.
const AT_MARK: char = '\u{1}';

/// Builds an error message that [`convert_error`] reports at `<path>.<suffix>` (or `[i]`-style
/// suffixes such as `thresholds[1]`).
pub(crate) fn at_message(suffix: &str, message: &str) -> String {
    format!("{AT_MARK}{suffix}{AT_MARK}{message}")
}

/// `a.b[1].c` from a serde_path_to_error path.
fn path_string(path: &serde_path_to_error::Path) -> String {
    let mut out = String::new();
    for seg in path.iter() {
        match seg {
            Segment::Seq { index } => out.push_str(&format!("[{index}]")),
            Segment::Map { key } => push_key(&mut out, key),
            Segment::Enum { .. } | Segment::Unknown => {}
        }
    }
    out
}

fn push_key(out: &mut String, key: &str) {
    if !out.is_empty() {
        out.push('.');
    }
    out.push_str(key);
}

/// The name between the first pair of backticks in a serde message.
fn backticked(msg: &str) -> Option<&str> {
    let start = msg.find('`')? + 1;
    let len = msg[start..].find('`')?;
    Some(&msg[start..start + len])
}

fn convert_error(err: serde_path_to_error::Error<serde_json::Error>) -> SpecError {
    let mut path = path_string(err.path());
    let raw = err.inner().to_string();
    // A message without position information: serde_json appends " at line N column M" only for text input.
    let msg = raw.as_str();
    if let Some(rest) = msg.strip_prefix(AT_MARK)
        && let Some((suffix, message)) = rest.split_once(AT_MARK)
    {
        if suffix.starts_with('[') {
            path.push_str(suffix);
        } else {
            push_key(&mut path, suffix);
        }
        return SpecError::new(path, message);
    }
    if msg.starts_with("unknown field `")
        && let Some(name) = backticked(msg)
    {
        // serde_path_to_error has usually recorded the unknown key already.
        if path != name && !path.ends_with(&format!(".{name}")) {
            push_key(&mut path, name);
        }
        return SpecError::new(path, unknown_field(name));
    }
    if msg.starts_with("missing field `")
        && let Some(name) = backticked(msg)
    {
        push_key(&mut path, name);
        return SpecError::new(path, "required");
    }
    SpecError::new(path, msg)
}

/// The dataset a `data` field points at; `path` is the field's path (`series[1].data`).
pub(crate) fn dataset<'a>(
    data: &'a [DataSet],
    slot: &DataSlot,
    path: &str,
) -> Result<&'a DataSet, SpecError> {
    data.get(slot.index as usize)
        .ok_or_else(|| SpecError::new(path, format!("internal data slot {} missing", slot.index)))
}

/// A column that must exist and be numeric (`F64` or `Time`).
///
/// `path` is the data field's path. Missing: `<path>: missing column "<name>"`; a string
/// column: `<path>.<name>: expected a number or time column`.
pub(crate) fn numeric_column<'a>(
    ds: &'a DataSet,
    path: &str,
    name: &str,
) -> Result<&'a Column, SpecError> {
    match ds.get(name) {
        None => Err(SpecError::new(path, format!("missing column \"{name}\""))),
        Some(Column::Str(_)) => Err(SpecError::new(
            format!("{path}.{name}"),
            "expected a number or time column",
        )),
        Some(col) => Ok(col),
    }
}
