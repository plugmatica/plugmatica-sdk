use crate::{WorkflowManagedResourceKind, WorkflowManagedResourceRef};
use serde::{Deserialize, Serialize};

/// An email submission through an opaque, host-managed SMTP Connection. No SMTP
/// address, credentials or TLS settings may be supplied by guest plugin code.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OutboundSmtpRequest {
    /// Enabled SMTP Connection selected by the workflow in its execution scope.
    pub connection: WorkflowManagedResourceRef,
    /// One recipient email address; bulk delivery is intentionally not supported.
    pub to: String,
    /// Email subject; cannot contain carriage returns or line feeds.
    pub subject: String,
    /// Plain text alternative.
    pub text: String,
    /// Optional HTML alternative.
    #[serde(default)]
    pub html: Option<String>,
}

impl OutboundSmtpRequest {
    /// Reject oversized payloads and header-injection characters before host transport.
    pub fn validation_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if self.connection.kind != WorkflowManagedResourceKind::Connection {
            errors.push("SMTP resource must be a Connection".into());
        }
        if let Err(error) = self.connection.validate() {
            errors.push(error);
        }
        if !valid_email(&self.to) {
            errors.push("SMTP recipient email is invalid".into());
        }
        if self.subject.trim().is_empty()
            || self.subject.chars().count() > 998
            || self.subject.chars().any(|c| c.is_control())
        {
            errors.push("SMTP subject is invalid".into());
        }
        if self.text.trim().is_empty() || self.text.len() > 256 * 1024 {
            errors.push("SMTP plain text body is missing or too large".into());
        }
        if self
            .html
            .as_ref()
            .is_some_and(|value| value.len() > 512 * 1024)
        {
            errors.push("SMTP HTML body is too large".into());
        }
        errors
    }
}

/// Small shape gate; the native MIME builder performs full mailbox parsing.
pub fn valid_email(raw: &str) -> bool {
    let email = raw.trim();
    if email.len() > 254
        || email.len() < 3
        || email.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let mut parts = email.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    !local.is_empty() && !domain.is_empty() && !domain.starts_with('.') && !domain.ends_with('.')
}

/// The native SMTP host confirmed that the server accepted the submission.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OutboundSmtpResponse {
    /// Host-generated receipt identifier for the accepted submission.
    pub message_id: String,
}

#[cfg(test)]
#[path = "../tests/unit/smtp.rs"]
mod tests;
