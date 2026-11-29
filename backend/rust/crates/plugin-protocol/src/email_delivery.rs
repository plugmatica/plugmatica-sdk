//! Public, host-neutral wire contract for the `email.delivery` provider point.
//!
//! `plugmatica.email` owns the semantic command, while independently installed
//! SMTP, Resend, and Zoho providers implement this same versioned contract.
//! This module contains only portable data and validation shared by callers;
//! providers retain their Connection, transport and upstream error policies.

use crate::WorkflowManagedResourceRef;
use serde::{Deserialize, Serialize};

/// Public capability/provider-point key used to discover Email delivery.
pub const EMAIL_DELIVERY_CAPABILITY: &str = "email.delivery";
/// Backend contract identity for Email delivery contributions.
pub const EMAIL_DELIVERY_CONTRACT_ID: &str = "plugmatica.email.delivery";
/// Current contract version advertised by the semantic Email plugin.
pub const EMAIL_DELIVERY_CONTRACT_VERSION: &str = "2.0.0";
/// Version requirement declared by independent Email delivery providers.
pub const EMAIL_DELIVERY_CONTRACT_REQUIREMENT: &str = "^2.0.0";

/// Shared delivery payload sent to any provider that can claim the Connection.
///
/// The managed Connection is resolved and authorized by the host; it never
/// carries credentials in this payload. Field normalization and authorization
/// remain owned by the semantic Email command and individual providers.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EmailDeliveryRequest {
    /// Reference to the host-managed Connection chosen for this send.
    pub connection: WorkflowManagedResourceRef,
    /// Destination address.
    pub to: String,
    /// Email subject.
    pub subject: String,
    /// Required plain-text alternative.
    pub text: String,
    /// Optional HTML alternative.
    #[serde(default)]
    pub html: Option<String>,
}

/// Wire response returned by every independent Email delivery provider.
///
/// Declining a Connection must serialize as `{ "handled": false }` without
/// optional fields. A claiming provider returns a receipt and provider key;
/// the semantic dispatcher validates their contents before accepting it.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EmailDeliveryProviderResult {
    /// Whether this provider owns and handled the selected Connection.
    pub handled: bool,
    /// Receipt identifier, present when successfully handled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    /// Provider key, present when successfully handled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

impl EmailDeliveryProviderResult {
    /// Decline a foreign or unavailable Connection without leaking details.
    pub fn declined() -> Self {
        Self {
            handled: false,
            message_id: None,
            provider: None,
        }
    }

    /// Report a successfully accepted provider message.
    ///
    /// Receipt and provider-key validity is checked by the semantic dispatcher.
    pub fn delivered(provider: impl Into<String>, message_id: impl Into<String>) -> Self {
        Self {
            handled: true,
            message_id: Some(message_id.into()),
            provider: Some(provider.into()),
        }
    }
}

/// Return the trimmed address when it matches the shared lightweight Email
/// and Resend address checks. This is not a general-purpose RFC parser.
///
/// Zoho sender/account rules are deliberately stricter and remain local.
/// The caller supplies its own field-specific error code and message.
pub fn normalized_delivery_address(value: &str) -> Option<&str> {
    let value = value.trim();
    let mut parts = value.split('@');
    let local = parts.next().unwrap_or_default();
    let domain = parts.next().unwrap_or_default();
    let valid = !local.is_empty()
        && !domain.is_empty()
        && parts.next().is_none()
        && value.len() <= 254
        && !value.chars().any(char::is_whitespace)
        && !value.chars().any(|character| character.is_control());
    valid.then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn request_wire_shape_and_optional_html_are_stable() {
        let value = json!({
            "connection": { "kind": "connection", "id": "11111111-2222-4333-8444-555555555555" },
            "to": "customer@example.com", "subject": "Welcome", "text": "Plain text"
        });
        let request: EmailDeliveryRequest = from_value(value.clone()).unwrap();
        assert_eq!(request.html, None);
        assert_eq!(
            to_value(&request).unwrap(),
            json!({
                "connection": value["connection"],
                "to": "customer@example.com", "subject": "Welcome", "text": "Plain text", "html": null
            })
        );
        let mut with_html = value;
        with_html["html"] = json!("<b>Welcome</b>");
        let decoded: EmailDeliveryRequest = from_value(with_html).unwrap();
        assert_eq!(decoded.html.as_deref(), Some("<b>Welcome</b>"));
    }

    #[test]
    fn request_rejects_unknown_fields() {
        let request = json!({
            "connection": { "kind": "connection", "id": "abc" },
            "to": "customer@example.com", "subject": "S", "text": "T", "extra": true
        });
        assert!(from_value::<EmailDeliveryRequest>(request).is_err());
    }

    #[test]
    fn provider_results_preserve_declines_and_claims() {
        let declined = EmailDeliveryProviderResult::declined();
        assert_eq!(to_value(&declined).unwrap(), json!({"handled":false}));
        assert_eq!(
            from_value::<EmailDeliveryProviderResult>(json!({"handled":false}))
                .unwrap()
                .message_id,
            None
        );
        let delivered = EmailDeliveryProviderResult::delivered("smtp", "msg_123");
        assert_eq!(
            to_value(&delivered).unwrap(),
            json!({
                "handled":true, "messageId":"msg_123", "provider":"smtp"
            })
        );
        assert!(from_value::<EmailDeliveryProviderResult>(json!({
            "handled": true, "messageId": "id", "provider": "smtp", "unexpected": 1
        }))
        .is_err());
    }

    #[test]
    fn address_check_matches_existing_email_and_resend_validation() {
        assert_eq!(
            normalized_delivery_address("  a@example.com  "),
            Some("a@example.com")
        );
        for bad in ["", "a", "@example.com", "a@", "a@b@c", "a b@c", "a@\rb"] {
            assert_eq!(normalized_delivery_address(bad), None, "{bad:?}");
        }
        assert!(normalized_delivery_address(&format!("{}@example.com", "a".repeat(243))).is_none());
    }
}
