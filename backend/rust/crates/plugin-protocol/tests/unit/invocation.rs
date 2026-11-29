use super::*;
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn round_trip(original: GuestInvocationValue) -> GuestInvocationValue {
    let encoded = serde_json::to_vec(&original).expect("guest value should serialize");
    serde_json::from_slice(&encoded).expect("guest value should deserialize")
}

#[test]
fn unit_guest_value_has_unambiguous_v2_wire_shape() {
    let original = GuestInvocationValue::Unit(GuestUnit {});
    let encoded = serde_json::to_value(&original).unwrap();

    assert_eq!(encoded, json!({ "kind": "unit", "value": {} }));
    assert_eq!(round_trip(original.clone()), original);
}

#[test]
fn default_hook_cannot_be_confused_with_unit() {
    let original = GuestInvocationValue::Hook(OperationHookResponse::default());
    let encoded = serde_json::to_value(&original).unwrap();

    assert_eq!(encoded, json!({ "kind": "hook", "value": {} }));
    let decoded = round_trip(original.clone());
    assert_eq!(decoded, original);
    assert!(matches!(decoded, GuestInvocationValue::Hook(_)));
}

#[test]
fn json_empty_object_cannot_be_confused_with_hook_or_unit() {
    let original = GuestInvocationValue::Json(json!({}));
    let encoded = serde_json::to_value(&original).unwrap();

    assert_eq!(encoded, json!({ "kind": "json", "value": {} }));
    let decoded = round_trip(original.clone());
    assert_eq!(decoded, original);
    assert!(matches!(
        decoded,
        GuestInvocationValue::Json(Value::Object(_))
    ));
}

#[test]
fn json_null_round_trips_as_json() {
    let original = GuestInvocationValue::Json(Value::Null);
    let encoded = serde_json::to_value(&original).unwrap();

    assert_eq!(encoded, json!({ "kind": "json", "value": null }));
    assert_eq!(round_trip(original.clone()), original);
}

#[test]
fn hook_guest_value_round_trips_as_hook() {
    let original = GuestInvocationValue::Hook(OperationHookResponse {
        payload_patch: Some(json!({ "status": "blocked" })),
        result_patch: None,
    });

    let decoded = round_trip(original.clone());
    assert_eq!(decoded, original);
    assert!(matches!(decoded, GuestInvocationValue::Hook(_)));
}

#[test]
fn http_guest_value_round_trips_as_http() {
    let original = GuestInvocationValue::Http(PluginHttpResponse {
        status: 200,
        body: json!({ "records": [{ "id": "REC-001" }] }),
        headers: BTreeMap::new(),
    });

    let decoded = round_trip(original.clone());
    assert_eq!(decoded, original);
    assert!(matches!(decoded, GuestInvocationValue::Http(_)));
}
