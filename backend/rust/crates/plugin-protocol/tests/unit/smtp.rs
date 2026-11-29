use crate::{
    OutboundSmtpRequest, OutboundSmtpResponse, WorkflowManagedResourceKind,
    WorkflowManagedResourceRef,
};

#[test]
fn outbound_smtp_request_is_bounded_and_rejects_header_injection() {
    let mut request = OutboundSmtpRequest {
        connection: WorkflowManagedResourceRef {
            kind: WorkflowManagedResourceKind::Connection,
            id: "11111111-2222-4333-8444-555555555555".into(),
        },
        to: "recipient@example.org".into(),
        subject: "Subject".into(),
        text: "Body".into(),
        html: Some("<p>Body</p>".into()),
    };
    assert!(request.validation_errors().is_empty());
    request.subject.push_str("\r\nCc: attacker@example.org");
    assert!(!request.validation_errors().is_empty());
    request.subject = "Subject".into();
    request.html = Some("a".repeat(600_000));
    assert!(!request.validation_errors().is_empty());
    request.html = None;
    request.to = "bad\n@example.org".into();
    assert!(!request.validation_errors().is_empty());
}

#[test]
fn wire_contract_exposes_only_opaque_connection_and_content() {
    let raw = serde_json::json!({"connection":{"kind":"connection","id":"11111111-2222-4333-8444-555555555555"},
        "to":"person@example.org","subject":"Hello","text":"Hi"});
    let parsed: OutboundSmtpRequest = serde_json::from_value(raw.clone()).unwrap();
    assert_eq!(
        serde_json::to_value(parsed)
            .unwrap()
            .get("connection")
            .unwrap(),
        raw.get("connection").unwrap()
    );
    assert!(serde_json::from_value::<OutboundSmtpRequest>(
        serde_json::json!({"connection":{"kind":"connection","id":"x"},
        "to":"a@example.org","subject":"s","text":"t","password":"leak"})
    )
    .is_err());
    assert_eq!(
        serde_json::to_value(OutboundSmtpResponse {
            message_id: "receipt".into()
        })
        .unwrap(),
        serde_json::json!({"messageId":"receipt"})
    );
}
