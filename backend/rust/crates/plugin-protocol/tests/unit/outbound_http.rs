use super::*;
use serde_json::json;

#[test]
fn host_patterns_are_exact_or_subdomain_only() {
    assert_eq!(
        normalize_outbound_http_host_pattern("*.SharePoint.COM.").unwrap(),
        "*.sharepoint.com"
    );
    assert!(outbound_http_host_matches(
        "*.sharepoint.com",
        "contoso.sharepoint.com"
    ));
    assert!(!outbound_http_host_matches(
        "*.sharepoint.com",
        "sharepoint.com"
    ));
    assert!(!outbound_http_host_matches(
        "*.sharepoint.com",
        "evilsharepoint.com"
    ));
    assert!(normalize_outbound_http_host_pattern("127.0.0.1").is_err());
    assert!(normalize_outbound_http_host_pattern("localhost").is_err());
}

#[test]
fn request_wire_shape_keeps_blob_bytes_out_of_json() {
    let request = OutboundHttpRequest {
        method: "put".to_string(),
        url: "https://files.example.com/document".to_string(),
        body: OutboundHttpRequestBody::Blob {
            blob: BlobRef::parse("blob-1").unwrap(),
        },
        response: OutboundHttpResponseMode::Inline,
        ..Default::default()
    };
    assert!(request.validation_errors().is_empty());
    assert_eq!(
        serde_json::to_value(request).unwrap(),
        json!({
            "method": "put",
            "profile": null,
            "connection": null,
            "url": "https://files.example.com/document",
            "headers": {},
            "body": { "kind": "blob", "blob": "blob-1" },
            "response": { "kind": "inline" },
            "timeoutMs": null,
            "maxResponseBytes": null
        })
    );
}

#[test]
fn rejects_unsafe_urls_headers_and_get_bodies() {
    let request = OutboundHttpRequest {
        method: "GET".to_string(),
        url: "http://metadata.internal/latest".to_string(),
        headers: BTreeMap::from([("X-Test".to_string(), "one\r\ntwo".to_string())]),
        body: OutboundHttpRequestBody::Json { value: json!({}) },
        ..Default::default()
    };
    let errors = request.validation_errors().join("; ");
    assert!(errors.contains("https://"));
    assert!(errors.contains("header"));
    assert!(errors.contains("GET and HEAD"));
}

#[test]
fn inline_request_limit_protects_the_json_host_call_channel() {
    let request = OutboundHttpRequest {
        method: "POST".to_string(),
        url: "https://api.example.com/items".to_string(),
        body: OutboundHttpRequestBody::Text {
            value: "x".repeat(MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES as usize + 1),
            content_type: None,
        },
        ..Default::default()
    };
    assert!(request
        .validation_errors()
        .iter()
        .any(|error| error.contains("use a BlobRef body")));
}
