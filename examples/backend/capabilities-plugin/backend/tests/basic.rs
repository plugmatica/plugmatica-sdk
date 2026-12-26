use plugmatica_example_capabilities::register_plugin;
use plugmatica_protocol::{
    GuestInvocation, GuestInvocationValue, OutboundHttpResponse, OutboundHttpResponseBody,
    OutboundSftpOperation, OutboundSftpRequest, OutboundSftpResponse, SftpEntry,
    WorkflowManagedResourceKind, WorkflowManagedResourceRef,
};
use plugmatica_sdk::PluginRegistry;
use plugmatica_testing::{assert_descriptor_valid, registry_from, TestRuntime};
use serde_json::{json, Value};

fn invoke(runtime: &TestRuntime, registry: &PluginRegistry, key: &str, payload: Value) -> Value {
    let response = runtime.invoke(
        "plugmatica.example-capabilities",
        "1.0.0",
        registry,
        GuestInvocation::Command {
            key: key.into(),
            payload,
        },
    );
    assert!(response.ok, "{key} failed: {response:?}");
    match response.value {
        Some(GuestInvocationValue::Json(value)) => value,
        other => panic!("expected JSON from {key}, got {other:?}"),
    }
}

#[test]
fn native_runtime_exercises_host_clients() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);

    runtime.register_object_read_result("runtime", "status", json!({ "state": "ready" }));
    runtime.register_object_write_result("runtime", "refresh", json!({ "accepted": true }));
    runtime.register_object_write_result(
        "notifications",
        "publish_self",
        json!({
            "id": "0f4dd61a-b96a-4ee4-b3c3-1197ac3814e1",
            "createdAt": "2026-09-12T12:00:00Z"
        }),
    );
    let objects = invoke(&runtime, &registry, "capabilities.objects", Value::Null);
    assert_eq!(objects["before"]["state"], json!("ready"));
    let notification = invoke(
        &runtime,
        &registry,
        "capabilities.notification",
        Value::Null,
    );
    assert_eq!(
        notification["notificationId"],
        json!("0f4dd61a-b96a-4ee4-b3c3-1197ac3814e1")
    );

    let settings = invoke(
        &runtime,
        &registry,
        "capabilities.settings-secrets",
        Value::Null,
    );
    assert_eq!(settings["batchSize"], json!(250));
    assert_eq!(settings["deleted"], json!(true));

    let preferences = invoke(
        &runtime,
        &registry,
        "capabilities.user-settings",
        json!({ "pageSize": 50 }),
    );
    assert_eq!(preferences["preferences"]["pageSize"], json!(50));
    assert_eq!(preferences["preferences"]["compact"], json!(false));
    assert_eq!(preferences["revision"], json!(1));

    let preferences = invoke(
        &runtime,
        &registry,
        "capabilities.user-settings",
        json!({ "pageSize": 100 }),
    );
    assert_eq!(preferences["preferences"]["pageSize"], json!(100));
    assert_eq!(preferences["revision"], json!(2));

    runtime.register_http_response(
        "POST",
        "https://api.example.com/items",
        OutboundHttpResponse {
            status: 201,
            headers: Default::default(),
            body: OutboundHttpResponseBody::Json {
                value: json!({ "created": true }),
            },
            final_url: "https://api.example.com/items".into(),
            redirects: vec![],
        },
    );
    let http = invoke(&runtime, &registry, "capabilities.http", Value::Null);
    assert_eq!(http["status"], json!(201));
    assert_eq!(runtime.http_requests().len(), 1);

    let sftp_request = OutboundSftpRequest {
        connection: WorkflowManagedResourceRef {
            kind: WorkflowManagedResourceKind::Connection,
            id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
        },
        operation: OutboundSftpOperation::List {
            path: "/inbox".into(),
        },
    };
    runtime.register_sftp_response(
        sftp_request.clone(),
        OutboundSftpResponse {
            entries: vec![SftpEntry {
                path: "/inbox/customer.csv".into(),
                kind: "file".into(),
                size_bytes: Some(3),
                modified_at: None,
            }],
            ..Default::default()
        },
    );
    let sftp = invoke(
        &runtime,
        &registry,
        "capabilities.sftp",
        json!({ "connection": sftp_request.connection.clone() }),
    );
    assert_eq!(sftp["entries"][0]["path"], json!("/inbox/customer.csv"));
    assert_eq!(runtime.sftp_requests(), vec![sftp_request]);

    runtime.register_workflow_result("documents.reindex", json!({ "accepted": true }));
    let workflow = invoke(
        &runtime,
        &registry,
        "capabilities.workflows",
        json!({ "documentPid": "document-1" }),
    );
    assert_eq!(workflow["sync"]["accepted"], json!(true));
    let execution_id = workflow["queued"]["executionId"]
        .as_str()
        .expect("queued workflow execution id");
    runtime.complete_workflow_success(execution_id, json!({ "indexed": 1 }));
    let workflow_status = invoke(
        &runtime,
        &registry,
        "capabilities.workflow-status",
        json!({ "executionId": execution_id }),
    );
    assert_eq!(workflow_status["status"], json!("succeeded"));
    assert_eq!(workflow_status["output"]["indexed"], json!(1));

    let platform_event = invoke(
        &runtime,
        &registry,
        "capabilities.platform-event",
        json!({ "id": "example-1" }),
    );
    assert_eq!(platform_event["published"], json!(true));
    assert_eq!(runtime.events()[0].0, "platform");
    assert_eq!(runtime.logs().len(), 1);

    let blob = invoke(
        &runtime,
        &registry,
        "capabilities.blob-roundtrip",
        Value::Null,
    );
    assert_eq!(blob["read"], json!(3));
    assert_eq!(blob["content"], json!("abc"));
    assert!(blob["downloadPath"]
        .as_str()
        .expect("download grant path")
        .starts_with("/api/runtime/blobs/transfers/"));
}
