use super::*;
use serde_json::json;

#[test]
fn create_keeps_one_wire_kind_with_optional_requested_identity() {
    let ordinary = HostCallRequest::EntityCreate {
        requested_pid: None,
        plugin: "example.owner".into(),
        entity: "customer".into(),
        schema_version: 1,
        data: json!({"name":"Acme"}),
        secrets: BTreeMap::new(),
    };
    let value = serde_json::to_value(&ordinary).unwrap();
    assert_eq!(value["kind"], "entity_create");
    assert!(value.get("requestedPid").is_none());
    let mut explicit = value;
    explicit["requestedPid"] = json!("e2b38660-86d8-4a0c-8faf-55b830bcbaf3");
    let decoded: HostCallRequest = serde_json::from_value(explicit).unwrap();
    assert!(matches!(
        decoded,
        HostCallRequest::EntityCreate {
            requested_pid: Some(_),
            ..
        }
    ));
}

#[test]
fn list_query_defaults_to_cursor_mode_without_aggregate_cost() {
    let query: EntityQuery =
        serde_json::from_value(json!({"limit":25,"afterPid":"cursor"})).unwrap();
    assert_eq!(query.limit, 25);
    assert!(!query.has_query_options());
    assert!(!query.include_total);
    let extended: EntityQuery = serde_json::from_value(json!({
        "offset":0,"sort":[{"field":"name","descending":false}],"includeTotal":true
    }))
    .unwrap();
    assert!(extended.has_query_options());
    assert_eq!(extended.offset, Some(0));
    let request = HostCallRequest::EntityList {
        plugin: "example.owner".into(),
        entity: "customer".into(),
        query: extended,
    };
    assert_eq!(
        serde_json::to_value(request).unwrap()["kind"],
        "entity_list"
    );
}

#[test]
fn entity_filter_operator_defaults_and_camel_case_values_are_stable() {
    let legacy: EntityFilter = serde_json::from_value(json!({
        "field":"status",
        "value":"active"
    }))
    .unwrap();
    assert_eq!(legacy.operator, EntityFilterOperator::Eq);

    let starts_with: EntityFilter = serde_json::from_value(json!({
        "field":"name",
        "operator":"startsWith",
        "value":"Ac"
    }))
    .unwrap();
    assert_eq!(starts_with.operator, EntityFilterOperator::StartsWith);
    assert_eq!(
        serde_json::to_value(starts_with.clone()).unwrap()["operator"],
        "startsWith"
    );
    assert!(!EntityQuery {
        filters: vec![legacy],
        ..Default::default()
    }
    .has_query_options());
    assert!(EntityQuery {
        filters: vec![starts_with],
        ..Default::default()
    }
    .has_query_options());
}

#[test]
fn object_read_uses_stable_wire_shape() {
    let request = HostCallRequest::ObjectRead {
        resource: "plugins".to_string(),
        operation: "summary".to_string(),
        payload: json!({ "includeDisabled": false }),
    };

    let encoded = serde_json::to_value(&request).unwrap();

    assert_eq!(
        encoded,
        json!({
            "kind": "object_read",
            "resource": "plugins",
            "operation": "summary",
            "payload": {
                "includeDisabled": false
            }
        })
    );
}

#[test]
fn object_read_round_trips() {
    let original = HostCallRequest::ObjectRead {
        resource: "plugins".to_string(),
        operation: "summary".to_string(),
        payload: Value::Null,
    };

    let encoded = serde_json::to_vec(&original).unwrap();
    let decoded: HostCallRequest = serde_json::from_slice(&encoded).unwrap();

    assert_eq!(decoded, original);
}

#[test]
fn object_write_uses_stable_wire_shape() {
    let request = HostCallRequest::ObjectWrite {
        resource: "workflows".to_string(),
        operation: "cancel".to_string(),
        payload: json!({ "pid": "workflow-1" }),
    };

    let encoded = serde_json::to_value(&request).unwrap();

    assert_eq!(
        encoded,
        json!({
            "kind": "object_write",
            "resource": "workflows",
            "operation": "cancel",
            "payload": {
                "pid": "workflow-1"
            }
        })
    );
}

#[test]
fn object_write_round_trips() {
    let original = HostCallRequest::ObjectWrite {
        resource: "runtime".to_string(),
        operation: "refresh".to_string(),
        payload: Value::Null,
    };

    let encoded = serde_json::to_vec(&original).unwrap();
    let decoded: HostCallRequest = serde_json::from_slice(&encoded).unwrap();

    assert_eq!(decoded, original);
}

#[test]
fn object_read_response_uses_generic_value_channel() {
    let response = HostCallResponse::value(json!({
        "installedPlugins": 4,
        "enabledPlugins": 3
    }));

    assert!(response.ok);
    assert_eq!(
        response.value,
        Some(json!({
            "installedPlugins": 4,
            "enabledPlugins": 3
        }))
    );
    assert!(response.error.is_none());
}

#[test]
fn user_setting_calls_use_current_user_wire_shapes() {
    let get = HostCallRequest::UserSettingGet {
        key: "customer.list".to_string(),
    };
    let set = HostCallRequest::UserSettingSetIfRevision {
        key: "customer.list".to_string(),
        value: json!({ "pageSize": 25 }),
        expected_revision: 2,
    };

    assert_eq!(
        serde_json::to_value(get).unwrap(),
        json!({
            "kind": "user_setting_get",
            "key": "customer.list"
        })
    );
    assert_eq!(
        serde_json::to_value(set).unwrap(),
        json!({
            "kind": "user_setting_set_if_revision",
            "key": "customer.list",
            "value": { "pageSize": 25 },
            "expectedRevision": 2
        })
    );
}

#[test]
fn versioned_setting_calls_use_stable_wire_shapes() {
    let get = HostCallRequest::SettingGetVersioned {
        key: "defaults".to_string(),
    };
    let set = HostCallRequest::SettingSetIfRevision {
        key: "defaults".to_string(),
        value: json!({ "status": "inactive" }),
        expected_revision: 3,
    };

    assert_eq!(
        serde_json::to_value(get).unwrap(),
        json!({
            "kind": "setting_get_versioned",
            "key": "defaults"
        })
    );
    assert_eq!(
        serde_json::to_value(set).unwrap(),
        json!({
            "kind": "setting_set_if_revision",
            "key": "defaults",
            "value": { "status": "inactive" },
            "expectedRevision": 3
        })
    );

    let response = StoredSettingWire {
        revision: 4,
        value: json!({ "status": "inactive" }),
    };
    assert_eq!(
        serde_json::to_value(response).unwrap(),
        json!({
            "revision": 4,
            "value": { "status": "inactive" }
        })
    );
}

#[test]
fn workflow_calls_use_stable_wire_shapes() {
    let execute = HostCallRequest::WorkflowExecute {
        request: WorkflowExecuteRequest {
            workflow: "documents.reindex".to_string(),
            payload: json!({ "document": "doc-1" }),
        },
    };
    let enqueue = HostCallRequest::WorkflowEnqueue {
        request: WorkflowEnqueueRequest {
            workflow: "documents.reindex".to_string(),
            payload: Value::Null,
        },
    };
    let get = HostCallRequest::WorkflowExecutionGet {
        request: WorkflowExecutionGetRequest {
            execution_id: "execution-1".to_string(),
        },
    };

    assert_eq!(
        serde_json::to_value(execute).unwrap(),
        json!({
            "kind": "workflow_execute",
            "request": {
                "workflow": "documents.reindex",
                "payload": { "document": "doc-1" }
            }
        })
    );
    assert_eq!(
        serde_json::to_value(enqueue).unwrap(),
        json!({
            "kind": "workflow_enqueue",
            "request": {
                "workflow": "documents.reindex",
                "payload": null
            }
        })
    );
    assert_eq!(
        serde_json::to_value(get).unwrap(),
        json!({
            "kind": "workflow_execution_get",
            "request": { "executionId": "execution-1" }
        })
    );
}

#[test]
fn outbound_http_call_uses_stable_wire_shape() {
    let request = HostCallRequest::OutboundHttp {
        request: crate::OutboundHttpRequest {
            method: "GET".to_string(),
            url: "https://api.example.com/status".to_string(),
            ..Default::default()
        },
    };
    assert_eq!(
        serde_json::to_value(request).unwrap(),
        json!({
            "kind": "outbound_http",
            "request": {
                "method": "GET",
                "profile": null,
                "connection": null,
                "url": "https://api.example.com/status",
                "headers": {},
                "body": { "kind": "empty" },
                "response": { "kind": "inline" },
                "timeoutMs": null,
                "maxResponseBytes": null
            }
        })
    );
}

#[test]
fn blob_control_calls_use_stable_wire_shapes() {
    let blob = crate::BlobRef::parse("blob-1").expect("blob reference");
    let create = HostCallRequest::BlobCreate {
        request: BlobCreateRequest {
            file_name: Some("report.pdf".to_string()),
            content_type: Some("application/pdf".to_string()),
            expected_size_bytes: Some(1024),
            expected_checksum: None,
            ..Default::default()
        },
    };
    let stat = HostCallRequest::BlobStat {
        request: BlobStatRequest { blob: blob.clone() },
    };
    let commit = HostCallRequest::BlobCommit {
        request: BlobCommitRequest {
            blob: blob.clone(),
            expected_revision: 1,
        },
    };
    let delete = HostCallRequest::BlobDelete {
        request: BlobDeleteRequest {
            blob,
            expected_revision: 2,
        },
    };

    assert_eq!(
        serde_json::to_value(create).expect("serialize create"),
        json!({
            "kind": "blob_create",
            "request": {
                "storageClass": "durable",
                "fileName": "report.pdf",
                "contentType": "application/pdf",
                "expectedSizeBytes": 1024,
                "expectedChecksum": null
            }
        })
    );
    assert_eq!(
        serde_json::to_value(stat).expect("serialize stat"),
        json!({ "kind": "blob_stat", "request": { "blob": "blob-1" } })
    );
    assert_eq!(
        serde_json::to_value(commit).expect("serialize commit"),
        json!({
            "kind": "blob_commit",
            "request": { "blob": "blob-1", "expectedRevision": 1 }
        })
    );
    assert_eq!(
        serde_json::to_value(delete).expect("serialize delete"),
        json!({
            "kind": "blob_delete",
            "request": { "blob": "blob-1", "expectedRevision": 2 }
        })
    );
}

#[test]
fn blob_stream_controls_carry_handles_but_never_content() {
    let blob = crate::BlobRef::parse("blob-1").expect("blob reference");
    let open_writer = HostCallRequest::BlobWriterOpen {
        request: crate::BlobWriterOpenRequest {
            blob: blob.clone(),
            expected_revision: 1,
        },
    };
    let finish_writer = HostCallRequest::BlobWriterFinish {
        request: crate::BlobWriterFinishRequest { handle: 7 },
    };
    let open_reader = HostCallRequest::BlobReaderOpen {
        request: crate::BlobReaderOpenRequest { blob },
    };

    assert_eq!(
        serde_json::to_value(open_writer).expect("serialize writer open"),
        json!({
            "kind": "blob_writer_open",
            "request": { "blob": "blob-1", "expectedRevision": 1 }
        })
    );
    assert_eq!(
        serde_json::to_value(finish_writer).expect("serialize writer finish"),
        json!({
            "kind": "blob_writer_finish",
            "request": { "handle": 7 }
        })
    );
    assert_eq!(
        serde_json::to_value(open_reader).expect("serialize reader open"),
        json!({
            "kind": "blob_reader_open",
            "request": { "blob": "blob-1" }
        })
    );
}

#[test]
fn blob_transfer_grant_call_contains_authority_but_never_content() {
    let request = HostCallRequest::BlobTransferGrantCreate {
        request: crate::BlobTransferGrantRequest {
            blob: crate::BlobRef::parse("blob-1").unwrap(),
            expected_revision: 3,
            operation: crate::BlobTransferOperation::Download,
            expires_in_seconds: Some(120),
        },
    };
    assert_eq!(
        serde_json::to_value(request).unwrap(),
        json!({
            "kind": "blob_transfer_grant_create",
            "request": {
                "blob": "blob-1",
                "expectedRevision": 3,
                "operation": "download",
                "expiresInSeconds": 120
            }
        })
    );
}
