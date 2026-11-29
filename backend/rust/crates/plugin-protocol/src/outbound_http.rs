use crate::{
    normalize_connection_profile_key, BlobMetadata, BlobRef, WorkflowManagedResourceKind,
    WorkflowManagedResourceRef,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Maximum supported outbound HTTP URL bytes.
pub const MAX_OUTBOUND_HTTP_URL_BYTES: usize = 8 * 1024;
/// Maximum supported outbound HTTP header count.
pub const MAX_OUTBOUND_HTTP_HEADER_COUNT: usize = 64;
/// Maximum supported outbound HTTP header bytes.
pub const MAX_OUTBOUND_HTTP_HEADER_BYTES: usize = 32 * 1024;
/// Maximum supported outbound HTTP redirects.
pub const MAX_OUTBOUND_HTTP_REDIRECTS: u32 = 10;
/// Maximum supported outbound HTTP timeout ms.
pub const MAX_OUTBOUND_HTTP_TIMEOUT_MS: u64 = 5 * 60 * 1_000;
/// Inline bodies share the 8 MiB JSON host-call channel. The smaller ceiling
/// leaves room for JSON escaping, headers and response metadata.
pub const MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES: u64 = 1024 * 1024;

/// Supported outbound HTTP methods.
pub const SUPPORTED_OUTBOUND_HTTP_METHODS: &[&str] =
    &["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

/// Normalizes an outbound method to the finite set implemented by the host.
pub fn normalize_outbound_http_method(value: &str) -> Result<String, String> {
    let method = value.trim().to_ascii_uppercase();
    if SUPPORTED_OUTBOUND_HTTP_METHODS.contains(&method.as_str()) {
        Ok(method)
    } else {
        Err(format!(
            "unsupported outbound HTTP method '{}'; expected one of {}",
            value.trim(),
            SUPPORTED_OUTBOUND_HTTP_METHODS.join(", "),
        ))
    }
}

/// Normalizes one exact DNS host or a leading-label wildcard such as
/// `*.sharepoint.com`. Schemes, ports, IP literals and broad public-suffix
/// wildcards are deliberately not valid manifest authorities.
pub fn normalize_outbound_http_host_pattern(value: &str) -> Result<String, String> {
    let normalized = value.trim().trim_end_matches('.').to_ascii_lowercase();
    if normalized.is_empty() || normalized.len() > 253 {
        return Err("HTTP host pattern must contain 1 to 253 bytes".to_string());
    }
    if normalized.contains("://")
        || normalized.contains('/')
        || normalized.contains(':')
        || normalized.contains('?')
        || normalized.contains('#')
    {
        return Err(
            "HTTP host pattern must be a DNS name without scheme, port or path".to_string(),
        );
    }

    let (wildcard, dns_name) = normalized
        .strip_prefix("*.")
        .map_or((false, normalized.as_str()), |name| (true, name));
    if dns_name.contains('*') {
        return Err("HTTP host wildcard is only allowed as the complete leading label".to_string());
    }
    if dns_name.eq_ignore_ascii_case("localhost") || dns_name.ends_with(".localhost") {
        return Err("localhost cannot be granted as an outbound HTTP host".to_string());
    }
    if dns_name.parse::<std::net::IpAddr>().is_ok() {
        return Err(
            "outbound HTTP host permissions must use DNS names, not IP literals".to_string(),
        );
    }

    let labels = dns_name.split('.').collect::<Vec<_>>();
    if labels.len() < 2 || (wildcard && labels.len() < 2) {
        return Err("outbound HTTP hosts must be fully qualified DNS names".to_string());
    }
    for label in labels {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err(format!(
                "HTTP host pattern '{}' is not a valid DNS name",
                value
            ));
        }
    }

    Ok(if wildcard {
        format!("*.{dns_name}")
    } else {
        dns_name.to_string()
    })
}

/// Returns true when an already normalized DNS host is accepted by a manifest
/// host pattern. A wildcard matches subdomains only, never the base domain.
pub fn outbound_http_host_matches(pattern: &str, host: &str) -> bool {
    let Ok(pattern) = normalize_outbound_http_host_pattern(pattern) else {
        return false;
    };
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if let Some(suffix) = pattern.strip_prefix("*.") {
        host.strip_suffix(suffix)
            .is_some_and(|prefix| prefix.ends_with('.') && prefix.len() > 1)
    } else {
        host == pattern
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported outbound HTTP request body values.
pub enum OutboundHttpRequestBody {
    #[default]
    /// Selects the empty form of `OutboundHttpRequestBody`.
    Empty,
    /// Selects the text form of `OutboundHttpRequestBody`.
    Text {
        /// Payload value.
        value: String,
        #[serde(default)]
        /// Optional media type for the content.
        content_type: Option<String>,
    },
    /// Selects the JSON form of `OutboundHttpRequestBody`.
    Json {
        /// Payload value.
        value: Value,
    },
    /// Streams a committed blob owned by the calling plugin and execution
    /// scope. The bytes never enter the JSON host-call payload.
    Blob {
        /// Blob reference addressed by this operation.
        blob: BlobRef,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported outbound HTTP response mode values.
pub enum OutboundHttpResponseMode {
    /// Accept a bounded JSON or UTF-8 text response in the host-call result.
    #[default]
    Inline,
    /// Stream the response into a new committed blob owned by the caller.
    Blob {
        #[serde(default)]
        /// Optional file name associated with the blob.
        file_name: Option<String>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for outbound HTTP.
pub struct OutboundHttpRequest {
    /// Normalized HTTP method.
    pub method: String,
    /// Optional host-managed connection profile selected by plugin-local key.
    /// With a profile, `url` may be an absolute path resolved under the profile's HTTPS base URL.
    pub profile: Option<String>,
    /// Optional opaque host-managed Connection selected by managed-resource PID.
    /// This is the preferred path for Workflow resource bindings.
    pub connection: Option<WorkflowManagedResourceRef>,
    /// URL associated with this `OutboundHttpRequest`.
    pub url: String,
    /// HTTP headers carried by this value.
    pub headers: BTreeMap<String, String>,
    /// Request or response body.
    pub body: OutboundHttpRequestBody,
    /// Response payload produced by the operation.
    pub response: OutboundHttpResponseMode,
    /// Per-request timeout that may only reduce the host configured timeout.
    pub timeout_ms: Option<u64>,
    /// Per-request response ceiling that may only reduce the host limit for the
    /// selected response mode.
    pub max_response_bytes: Option<u64>,
}

impl OutboundHttpRequest {
    /// Returns every validation error found in this value.
    pub fn validation_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if let Err(error) = normalize_outbound_http_method(&self.method) {
            errors.push(error);
        }
        let url = self.url.trim();
        if url.is_empty() || url.len() > MAX_OUTBOUND_HTTP_URL_BYTES {
            errors.push(format!(
                "url must contain 1 to {MAX_OUTBOUND_HTTP_URL_BYTES} bytes"
            ));
        }
        if self.profile.is_some() && self.connection.is_some() {
            errors.push(
                "outbound HTTP request must use either profile or connection, not both".to_string(),
            );
        }
        if let Some(connection) = &self.connection {
            if connection.kind != WorkflowManagedResourceKind::Connection {
                errors.push(
                    "outbound HTTP connection reference must have kind 'connection'".to_string(),
                );
            }
            if let Err(error) = connection.validate() {
                errors.push(error);
            }
        }
        if let Some(profile) = self.profile.as_deref() {
            if let Err(error) = normalize_connection_profile_key(profile) {
                errors.push(error);
            }
            if !url.starts_with('/') && !url.starts_with("https://") {
                errors.push(
                    "profile-backed outbound HTTP URL must be https:// or an absolute path"
                        .to_string(),
                );
            }
        } else if self.connection.is_some() {
            if !url.starts_with('/') && !url.starts_with("https://") {
                errors.push(
                    "connection-backed outbound HTTP URL must be https:// or an absolute path"
                        .to_string(),
                );
            }
        } else if !url.starts_with("https://") {
            errors.push("outbound HTTP requires an https:// URL".to_string());
        }
        if self.headers.len() > MAX_OUTBOUND_HTTP_HEADER_COUNT {
            errors.push(format!(
                "headers cannot contain more than {MAX_OUTBOUND_HTTP_HEADER_COUNT} entries"
            ));
        }
        let header_bytes = self
            .headers
            .iter()
            .map(|(name, value)| name.len().saturating_add(value.len()))
            .sum::<usize>();
        if header_bytes > MAX_OUTBOUND_HTTP_HEADER_BYTES {
            errors.push(format!(
                "headers cannot exceed {MAX_OUTBOUND_HTTP_HEADER_BYTES} bytes"
            ));
        }
        for (name, value) in &self.headers {
            if name.trim().is_empty()
                || !name.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric()
                        || matches!(
                            byte,
                            b'!' | b'#'
                                ..=b'\''
                                    | b'*'
                                    | b'+'
                                    | b'-'
                                    | b'.'
                                    | b'^'
                                    | b'_'
                                    | b'`'
                                    | b'|'
                                    | b'~'
                        )
                })
                || value
                    .chars()
                    .any(|character| matches!(character, '\r' | '\n'))
            {
                errors.push(format!("header '{}' is invalid", name));
            }
        }
        if !matches!(self.body, OutboundHttpRequestBody::Empty)
            && self
                .headers
                .keys()
                .any(|name| name.trim().eq_ignore_ascii_case("content-type"))
        {
            errors.push(
                "content-type for a request body must be declared by the body or blob metadata"
                    .to_string(),
            );
        }
        if self
            .timeout_ms
            .is_some_and(|timeout| timeout == 0 || timeout > MAX_OUTBOUND_HTTP_TIMEOUT_MS)
        {
            errors.push(format!(
                "timeoutMs must be between 1 and {MAX_OUTBOUND_HTTP_TIMEOUT_MS}"
            ));
        }
        if self.max_response_bytes == Some(0) {
            errors.push("maxResponseBytes must be greater than zero".to_string());
        }
        match &self.body {
            OutboundHttpRequestBody::Text { value, .. }
                if value.len() as u64 > MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES =>
            {
                errors.push(format!(
                    "inline text body exceeds {MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES} bytes; use a BlobRef body"
                ));
            }
            OutboundHttpRequestBody::Json { value }
                if serde_json::to_vec(value)
                    .map(|bytes| bytes.len() as u64 > MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES)
                    .unwrap_or(true) =>
            {
                errors.push(format!(
                    "inline JSON body exceeds {MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES} bytes; use a BlobRef body"
                ));
            }
            _ => {}
        }
        if !matches!(self.body, OutboundHttpRequestBody::Empty)
            && matches!(
                normalize_outbound_http_method(&self.method).as_deref(),
                Ok("GET" | "HEAD")
            )
        {
            errors.push("GET and HEAD outbound requests cannot contain bodies".to_string());
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[allow(clippy::large_enum_variant)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported outbound HTTP response body values.
pub enum OutboundHttpResponseBody {
    /// Carries empty response content.
    Empty,
    /// Carries text response content.
    Text {
        #[doc = "Decoded response text."]
        value: String,
    },
    /// Carries JSON response content.
    Json {
        #[doc = "Decoded JSON response value."]
        value: Value,
    },
    /// Carries blob response content.
    Blob {
        #[doc = "Metadata identifying the response blob."]
        metadata: BlobMetadata,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for outbound HTTP.
pub struct OutboundHttpResponse {
    /// Current status of this value.
    pub status: u16,
    /// HTTP headers carried by this value.
    pub headers: BTreeMap<String, String>,
    /// Request or response body.
    pub body: OutboundHttpResponseBody,
    /// Final URL associated with this `OutboundHttpResponse`.
    pub final_url: String,
    /// Redirects associated with this `OutboundHttpResponse`.
    pub redirects: Vec<String>,
}

#[cfg(test)]
#[path = "../tests/unit/outbound_http.rs"]
mod tests;
