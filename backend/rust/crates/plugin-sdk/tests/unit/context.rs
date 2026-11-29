use super::*;
use plugmatica_protocol::{
    HostCallResponse, PluginActor, PluginExecutionScope, PluginInvocationContext,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Deserialize, PartialEq, Eq)]
struct ExampleResult {
    value: String,
}

fn test_context() -> PluginContext {
    PluginContext::new(PluginInvocationContext {
        plugin_key: "example.plugin".to_string(),

        plugin_version: "1.0.0".to_string(),

        actor: PluginActor::default(),

        scope: PluginExecutionScope::runtime(),

        invocation_id: "invocation-1".to_string(),

        correlation_id: "correlation-1".to_string(),

        depth: 0,
    })
}

#[test]
fn clock_uses_existing_object_read() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::ObjectRead {
            resource,
            operation,
            payload,
        } => {
            assert_eq!(resource, "clock");
            assert_eq!(operation, "now");
            assert!(payload.is_null());
            HostCallResponse::value(json!("2026-09-01T12:00:00+00:00"))
        }
        other => panic!("Unexpected clock transport: {other:?}"),
    });
    assert_eq!(test_context().now().unwrap(), "2026-09-01T12:00:00+00:00");
}

#[test]
fn object_read_uses_generic_host_call() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::ObjectRead {
            resource,
            operation,
            payload,
        } => {
            assert_eq!(resource, "example.resource",);

            assert_eq!(operation, "lookup",);

            assert_eq!(
                payload,
                json!({
                    "key": "abc"
                }),
            );

            HostCallResponse::value(json!({
                "value": "result"
            }))
        }

        other => {
            panic!("unexpected host call: {other:?}")
        }
    });

    let result: ExampleResult = test_context()
        .objects()
        .read(
            "example.resource",
            "lookup",
            json!({
                "key": "abc"
            }),
        )
        .expect("object read should succeed");

    assert_eq!(
        result,
        ExampleResult {
            value: "result".to_string(),
        },
    );
}

#[test]
fn object_read_propagates_host_failure() {
    let _guard = crate::native_host::install(|_| {
        HostCallResponse::failure(plugmatica_protocol::PluginInvocationError {
            code: "capability_denied".to_string(),

            message: "object read is not permitted".to_string(),

            status: Some(403),

            details: None,
        })
    });

    let error = test_context()
        .objects()
        .read::<_, ExampleResult>("example.resource", "lookup", json!({}))
        .expect_err("host failure must become an SDK error");

    assert_eq!(error.code(), "capability_denied",);

    assert_eq!(error.status_code(), Some(403),);
}

#[test]
fn object_write_uses_generic_host_call() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::ObjectWrite {
            resource,
            operation,
            payload,
        } => {
            assert_eq!(resource, "example.resource");
            assert_eq!(operation, "refresh");
            assert_eq!(payload, json!({ "force": true }));

            HostCallResponse::value(json!({
                "value": "refreshed"
            }))
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let result: ExampleResult = test_context()
        .objects()
        .write("example.resource", "refresh", json!({ "force": true }))
        .expect("object write should succeed");

    assert_eq!(
        result,
        ExampleResult {
            value: "refreshed".to_string(),
        }
    );
}

#[test]
fn notification_publish_self_uses_capability_checked_object_write() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::ObjectWrite {
            resource,
            operation,
            payload,
        } => {
            assert_eq!(resource, "notifications");
            assert_eq!(operation, "publish_self");
            assert_eq!(
                payload,
                json!({
                    "kind": "warning",
                    "title": "Approval required",
                    "description": "Order 42 needs review.",
                    "actionLabel": "Open order",
                    "actionPath": "/orders/42",
                    "idempotencyKey": "order-42-review"
                })
            );
            HostCallResponse::value(json!({"id": "notification-1"}))
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let result = test_context()
        .notifications()
        .publish_self(NotificationInput {
            kind: NotificationKind::Warning,
            title: "Approval required".to_string(),
            description: Some("Order 42 needs review.".to_string()),
            action_label: Some("Open order".to_string()),
            action_path: Some("/orders/42".to_string()),
            idempotency_key: Some("order-42-review".to_string()),
        })
        .expect("notification publish should succeed");

    assert_eq!(result.id, "notification-1");
}

#[test]
fn notification_publish_user_includes_explicit_recipient() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::ObjectWrite {
            resource,
            operation,
            payload,
        } => {
            assert_eq!(resource, "notifications");
            assert_eq!(operation, "publish_user");
            assert_eq!(payload["userPid"], "11111111-1111-1111-1111-111111111111");
            assert_eq!(payload["notification"]["kind"], "info");
            assert_eq!(payload["notification"]["title"], "Import complete");
            HostCallResponse::value(json!({"id": "notification-2"}))
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let result = test_context()
        .notifications()
        .publish_user(
            "11111111-1111-1111-1111-111111111111",
            NotificationInput {
                kind: NotificationKind::Info,
                title: "Import complete".to_string(),
                description: None,
                action_label: None,
                action_path: None,
                idempotency_key: Some("import-77".to_string()),
            },
        )
        .expect("notification publish should succeed");

    assert_eq!(result.id, "notification-2");
}

#[test]
fn object_write_rejects_invalid_payload_before_host_call() {
    struct InvalidPayload;

    impl Serialize for InvalidPayload {
        fn serialize<S>(&self, _serializer: S) -> std::result::Result<S::Ok, S::Error>
        where
            S: serde::Serializer,
        {
            Err(serde::ser::Error::custom("invalid test payload"))
        }
    }

    let error = test_context()
        .objects()
        .write::<_, Value>("example.resource", "refresh", InvalidPayload)
        .expect_err("invalid payload should fail before dispatch");

    assert_eq!(error.code(), "invalid_object_write_payload");
}
#[test]
fn versioned_setting_get_decodes_value_and_revision() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::SettingGetVersioned { key } => {
            assert_eq!(key, "defaults");
            HostCallResponse::value(
                serde_json::to_value(plugmatica_protocol::StoredSettingWire {
                    revision: 7,
                    value: json!({ "status": "active" }),
                })
                .unwrap(),
            )
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let stored = test_context()
        .settings()
        .get_versioned::<Value>("defaults")
        .expect("versioned setting read should succeed")
        .expect("setting should exist");

    assert_eq!(stored.revision, 7);
    assert_eq!(stored.value, json!({ "status": "active" }));
}

#[test]
fn versioned_setting_default_is_read_only_and_preserves_revision_zero() {
    #[derive(Debug, serde::Serialize, serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Policy {
        max_rows: u32,
    }
    impl Default for Policy {
        fn default() -> Self {
            Self { max_rows: 42 }
        }
    }

    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::SettingGetVersioned { key } => {
            assert_eq!(key, "policy");
            HostCallResponse::value(serde_json::Value::Null)
        }
        other => panic!("must not write a synthesized default: {other:?}"),
    });

    let current = test_context()
        .settings()
        .get_versioned_or_default::<Policy>("policy")
        .expect("missing settings must resolve to defaults");
    assert_eq!(current.revision, 0);
    assert_eq!(current.value.max_rows, 42);
    assert_eq!(
        current.into_flattened_json().unwrap(),
        json!({
            "maxRows": 42,
            "revision": 0,
        })
    );
}

#[test]
fn versioned_setting_malformed_stored_value_is_not_replaced_by_default() {
    #[derive(serde::Deserialize, Default, Debug)]
    struct Policy {
        _required_number: u32,
    }

    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::SettingGetVersioned { key } => {
            assert_eq!(key, "policy");
            HostCallResponse::value(json!({
                "value": { "_required_number": "invalid" },
                "revision": 7,
            }))
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let error = test_context()
        .settings()
        .get_versioned_or_default::<Policy>("policy")
        .expect_err("invalid persisted data must fail closed");
    assert!(error.to_string().contains("Invalid setting value"));
}

#[test]
fn flat_versioned_setting_rejects_revision_field_collision() {
    let stored = super::VersionedSetting {
        value: json!({"revision": 999, "value": true}),
        revision: 7,
    };
    let error = stored
        .into_flattened_json()
        .expect_err("policy must not shadow stored revision");
    assert!(error.to_string().contains("already contains revision"));
}

#[test]
fn current_user_setting_defaults_use_user_scoped_host_call() {
    #[derive(serde::Deserialize)]
    struct Preferences {
        page_size: u32,
    }
    impl Default for Preferences {
        fn default() -> Self {
            Self { page_size: 25 }
        }
    }
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::UserSettingGetVersioned { key } => {
            assert_eq!(key, "customer.list");
            HostCallResponse::value(serde_json::Value::Null)
        }
        other => panic!("unexpected host call: {other:?}"),
    });
    let current = test_context()
        .user_settings()
        .get_versioned_or_default::<Preferences>("customer.list")
        .expect("missing user preference should use default");
    assert_eq!(current.revision, 0);
    assert_eq!(current.value.page_size, 25);
}

#[test]
fn user_setting_get_uses_current_user_host_call() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::UserSettingGetVersioned { key } => {
            assert_eq!(key, "customer.list");
            HostCallResponse::value(
                serde_json::to_value(plugmatica_protocol::StoredSettingWire {
                    revision: 5,
                    value: json!({ "pageSize": 25 }),
                })
                .unwrap(),
            )
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let stored = test_context()
        .user_settings()
        .get_versioned::<Value>("customer.list")
        .expect("user setting read should succeed")
        .expect("user setting should exist");

    assert_eq!(stored.revision, 5);
    assert_eq!(stored.value, json!({ "pageSize": 25 }));
}

#[test]
fn conditional_user_setting_write_propagates_revision_conflict() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::UserSettingSetIfRevision {
            key,
            value,
            expected_revision,
        } => {
            assert_eq!(key, "customer.list");
            assert_eq!(value, json!({ "pageSize": 50 }));
            assert_eq!(expected_revision, 2);
            HostCallResponse::failure(plugmatica_protocol::PluginInvocationError {
                code: "setting_revision_conflict".to_string(),
                message: "Setting revision does not match".to_string(),
                status: Some(409),
                details: Some(json!({
                    "expectedRevision": 2,
                    "actualRevision": 3,
                })),
            })
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let error = test_context()
        .user_settings()
        .set_if_revision("customer.list", json!({ "pageSize": 50 }), 2)
        .expect_err("stale user setting write must fail");

    assert_eq!(error.code(), "setting_revision_conflict");
    assert_eq!(error.status_code(), Some(409));
}

#[test]
fn conditional_setting_write_propagates_revision_conflict() {
    let _guard = crate::native_host::install(|request| match request {
        HostCallRequest::SettingSetIfRevision {
            key,
            value,
            expected_revision,
        } => {
            assert_eq!(key, "defaults");
            assert_eq!(value, json!({ "status": "inactive" }));
            assert_eq!(expected_revision, 3);
            HostCallResponse::failure(plugmatica_protocol::PluginInvocationError {
                code: "setting_revision_conflict".to_string(),
                message: "Setting revision does not match".to_string(),
                status: Some(409),
                details: Some(json!({
                    "expectedRevision": 3,
                    "actualRevision": 4,
                })),
            })
        }
        other => panic!("unexpected host call: {other:?}"),
    });

    let error = test_context()
        .settings()
        .set_if_revision("defaults", json!({ "status": "inactive" }), 3)
        .expect_err("stale setting write must fail");

    assert_eq!(error.code(), "setting_revision_conflict");
    assert_eq!(error.status_code(), Some(409));
}
