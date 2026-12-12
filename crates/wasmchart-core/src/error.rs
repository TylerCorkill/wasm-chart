//! Errors that carry the path of the offending spec or data field.

use std::fmt;

/// An error located by a path such as `series[1].data.ms`.
///
/// `Display` renders `"{path}: {message}"`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpecError {
    /// Where the problem is, used verbatim (may be empty).
    pub path: String,
    /// What is wrong.
    pub message: String,
}

impl SpecError {
    /// Builds an error from a path and a message.
    pub fn new(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for SpecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

impl std::error::Error for SpecError {}
