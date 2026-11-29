//! Small, host-neutral building blocks for common guest input validation.
//!
//! These helpers do not confer authorization: a reference is only syntax, a
//! foreign visibility read still goes through the host, and an actor PID does
//! not assert that the actor is a user.

use crate::{EntityRef, Error, Result};

/// How a text field's declared maximum is measured. Protocol reference PIDs
/// have their own byte limit and must continue to use `EntityRef::new`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextLimit {
    /// Count Unicode scalar values (the existing guest/kiosk input contract).
    Characters(usize),
    /// Count UTF-8 bytes when the field contract is byte-oriented.
    Bytes(usize),
}

impl TextLimit {
    fn exceeded(self, value: &str) -> bool {
        match self {
            Self::Characters(max) => value.chars().count() > max,
            Self::Bytes(max) => value.len() > max,
        }
    }

    fn description(self) -> String {
        match self {
            Self::Characters(max) => format!("{max} characters"),
            Self::Bytes(max) => format!("{max} bytes"),
        }
    }
}

/// Trims text, returning `None` for empty/whitespace-only values. This never
/// truncates or enforces a length; domain-specific validation remains local.
pub fn optional_text(value: impl AsRef<str>) -> Option<String> {
    let trimmed = value.as_ref().trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// Trims and validates a required field using the caller's field identifier.
/// The stable errors are `<field>_required` and `<field>_too_long` (HTTP 400).
/// Use `TextLimit::Characters` or `TextLimit::Bytes` explicitly.
pub fn required_text(value: impl AsRef<str>, field: &str, limit: TextLimit) -> Result<String> {
    let trimmed = value.as_ref().trim();
    if trimmed.is_empty() {
        return Err(Error::bad_request(
            format!("{field}_required"),
            format!("{field} is required"),
        ));
    }
    if limit.exceeded(trimmed) {
        return Err(Error::bad_request(
            format!("{field}_too_long"),
            format!("{field} exceeds {}", limit.description()),
        ));
    }
    Ok(trimmed.to_owned())
}

/// Trims an optional field and applies a declared maximum if it is present.
/// Preserves the existing optional-input error `value_too_long` (HTTP 400).
pub fn bounded_optional_text(
    value: Option<impl AsRef<str>>,
    limit: TextLimit,
) -> Result<Option<String>> {
    let Some(trimmed) = value.and_then(optional_text) else {
        return Ok(None);
    };
    if limit.exceeded(&trimmed) {
        return Err(Error::bad_request(
            "value_too_long",
            format!("Value exceeds {}", limit.description()),
        ));
    }
    Ok(Some(trimmed))
}

/// Constructs a validated entity reference with a caller-owned error code.
/// The protocol's `EntityRef::new` remains the single syntax validator; a
/// well-formed reference does not prove the target exists or is visible.
pub fn entity_ref(
    plugin: impl Into<String>,
    entity: impl Into<String>,
    pid: impl Into<String>,
    invalid_code: impl Into<String>,
) -> Result<EntityRef> {
    EntityRef::new(plugin, entity, pid).map_err(|message| Error::bad_request(invalid_code, message))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_limits_are_explicit_about_unicode() {
        assert_eq!(optional_text(" \t "), None);
        assert_eq!(optional_text("  é  "), Some("é".to_owned()));
        assert_eq!(
            required_text("  é  ", "name", TextLimit::Characters(1)).unwrap(),
            "é"
        );
        let error = required_text("é", "name", TextLimit::Bytes(1)).unwrap_err();
        assert_eq!(error.code(), "name_too_long");
        assert_eq!(error.status_code(), Some(400));
        assert_eq!(
            required_text(" \t ", "name", TextLimit::Characters(10))
                .unwrap_err()
                .code(),
            "name_required"
        );
        assert_eq!(
            bounded_optional_text(Some(" \t "), TextLimit::Characters(1)).unwrap(),
            None
        );
        assert_eq!(
            bounded_optional_text(Some("é"), TextLimit::Characters(1)).unwrap(),
            Some("é".to_owned())
        );
        assert_eq!(
            bounded_optional_text(Some("é"), TextLimit::Bytes(1))
                .unwrap_err()
                .code(),
            "value_too_long"
        );
    }

    #[test]
    fn entity_references_use_protocol_validation_and_caller_codes() {
        assert_eq!(
            entity_ref("p.example", "customer", "ab c", "bad_ref")
                .unwrap_err()
                .code(),
            "bad_ref"
        );
        let reference = entity_ref("p.example", "customer", "abc", "bad_ref").unwrap();
        assert_eq!(reference.pid, "abc");
        assert!(reference
            .validate_target(&crate::EntityRefTarget::new("p.example", "customer"))
            .is_ok());
        assert!(reference
            .validate_target(&crate::EntityRefTarget::new("p.example", "document"))
            .is_err());
    }
}
