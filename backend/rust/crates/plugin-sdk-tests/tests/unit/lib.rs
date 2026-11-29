use super::{assert_descriptor_valid, TestRuntime};
use plugmatica_protocol::{
    BackendOperationPhase, BackendSurface, EntityDescriptor, ExtensionVisibility, FieldSensitivity,
    GuestInvocation, GuestInvocationValue, PluginExecutionScope,
};
use plugmatica_sdk::prelude::*;

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[serde(rename_all = "camelCase")]
#[plugin_entity(name = "sample", version = 3)]
struct SampleEntity {
    #[plugin_id]
    id: PluginId,
    #[plugin_index]
    code: String,
    #[plugin_sensitive(read_capability = "sample.private.read")]
    private_note: Option<String>,
    #[plugin_secret]
    token: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(name = "internal_sample", version = 1, visibility = "internal")]
struct InternalSampleEntity {
    #[plugin_id]
    id: PluginId,
}

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(name = "renamed_sample", version = 2, removed_field("obsolete"))]
struct RenamedSampleEntity {
    #[plugin_id]
    id: PluginId,
    #[plugin_rename(from = "vat_number")]
    tax_number: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[serde(rename_all = "camelCase")]
#[plugin_entity(name = "raw_identifier_sample", version = 1)]
struct RawIdentifierSampleEntity {
    #[plugin_id]
    id: PluginId,
    #[plugin_index]
    r#type: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(name = "blob_backed_sample", version = 1)]
struct BlobBackedSampleEntity {
    #[plugin_id]
    id: PluginId,
    content: BlobRef,
    preview: Option<BlobRef>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(name = "semantic_reference_sample", version = 1)]
struct SemanticReferenceSample {
    #[plugin_id]
    id: PluginId,
    #[plugin_entity_ref(plugin = "plugmatica.customer", entity = "customer")]
    customer: EntityRef,
}

fn value_handler(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(payload)
}

fn single_provider_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let value: Option<Value> = ctx.plugins().provider(
        "sample.providers",
        "sample.primary",
        serde_json::json!({ "request": true }),
    )?;
    Ok(value.unwrap_or(Value::Null))
}

fn multiple_provider_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let values: Vec<Value> = ctx.plugins().providers(
        "sample.providers",
        "sample.enrichers",
        serde_json::json!({ "request": true }),
    )?;
    Ok(Value::Array(values))
}

fn object_client_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let before: Value = ctx.objects().read("runtime", "status", json!({}))?;
    let updated: Value = ctx
        .objects()
        .write("runtime", "refresh", json!({ "force": true }))?;

    Ok(json!({
        "before": before,
        "updated": updated,
    }))
}

fn workflow_client_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let sync: Value = ctx.workflows().execute("documents.reindex", &payload)?;
    let queued = ctx.workflows().enqueue("documents.reindex", &payload)?;
    let pending = ctx.workflows().get(&queued.execution_id)?;
    Ok(json!({ "sync": sync, "queued": queued, "pending": pending }))
}

fn workflow_get_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let execution_id = payload
        .get("executionId")
        .and_then(Value::as_str)
        .ok_or_else(|| Error::bad_request("execution_id_required", "executionId is required"))?;
    serde_json::to_value(ctx.workflows().get(execution_id)?)
        .map_err(|error| Error::internal(format!("workflow status is invalid: {error}")))
}

fn outbound_http_client_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let request: OutboundHttpRequest = serde_json::from_value(payload)
        .map_err(|error| Error::bad_request("invalid_http_test_payload", error.to_string()))?;
    serde_json::to_value(ctx.http().send(request)?)
        .map_err(|error| Error::internal(format!("HTTP response is invalid: {error}")))
}

/// Reference SFTP importer: discover one remote file and ask the host to
/// stream it directly into managed blob storage.
fn reference_sftp_import_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let connection: WorkflowManagedResourceRef = serde_json::from_value(
        payload
            .get("connection")
            .cloned()
            .ok_or_else(|| Error::bad_request("connection_required", "connection is required"))?,
    )
    .map_err(|error| Error::bad_request("invalid_connection", error.to_string()))?;
    let list = ctx.sftp().execute(OutboundSftpRequest {
        connection: connection.clone(),
        operation: OutboundSftpOperation::List {
            path: "/inbox".to_string(),
        },
    })?;
    let path = list
        .entries
        .first()
        .map(|entry| entry.path.clone())
        .ok_or_else(|| Error::not_found("sftp_inbox_empty", "SFTP inbox is empty"))?;
    let downloaded = ctx.sftp().execute(OutboundSftpRequest {
        connection,
        operation: OutboundSftpOperation::Download {
            path,
            file_name: Some("customers.ndjson".to_string()),
        },
    })?;
    serde_json::to_value(downloaded)
        .map_err(|error| Error::internal(format!("SFTP response is invalid: {error}")))
}

fn custom_surface_handler(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({ "handled": true, "payload": payload }))
}

fn blob_create_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let created = ctx.blobs().create(BlobCreateRequest {
        storage_class: Default::default(),
        file_name: Some("empty.txt".to_string()),
        content_type: Some("text/plain".to_string()),
        expected_size_bytes: Some(0),
        expected_checksum: None,
    })?;
    let stat = ctx.blobs().stat(created.blob.clone())?;

    Ok(json!({ "created": created, "stat": stat }))
}

fn blob_commit_delete_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let request: BlobCommitRequest = serde_json::from_value(payload)
        .map_err(|error| Error::bad_request("invalid_blob_test_payload", error.to_string()))?;
    let committed = ctx.blobs().commit(request)?;
    let deleted = ctx.blobs().delete(BlobDeleteRequest {
        blob: committed.blob.clone(),
        expected_revision: committed.revision,
    })?;

    Ok(json!({
        "committed": committed,
        "deleted": deleted,
    }))
}

fn blob_stream_roundtrip_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let content = b"Plugmatica blob streaming crosses several reader chunks";
    let (created, mut writer) = ctx.blobs().create_writer(BlobCreateRequest {
        storage_class: Default::default(),
        file_name: Some("roundtrip.txt".to_string()),
        content_type: Some("text/plain".to_string()),
        expected_size_bytes: Some(content.len() as u64),
        expected_checksum: None,
    })?;
    writer.write_all(&content[..17])?;
    writer.write_all(&content[17..])?;
    let completed = writer.finish()?;
    let committed = ctx.blobs().commit(BlobCommitRequest {
        blob: completed.blob.clone(),
        expected_revision: completed.revision,
    })?;

    let mut reader = ctx.blobs().open_reader(committed.blob.clone())?;
    let mut output = Vec::new();
    let mut chunk = [0_u8; 7];
    loop {
        let read = reader.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        output.extend_from_slice(&chunk[..read]);
    }
    let read_bytes = reader.read_bytes();
    reader.close()?;

    Ok(json!({
        "blob": created.blob,
        "completedRevision": completed.revision,
        "committedRevision": committed.revision,
        "readBytes": read_bytes,
        "content": String::from_utf8(output).expect("test content is UTF-8"),
    }))
}

fn blob_stream_size_violation_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let (_created, mut writer) = ctx.blobs().create_writer(BlobCreateRequest {
        storage_class: Default::default(),
        file_name: None,
        content_type: None,
        expected_size_bytes: Some(3),
        expected_checksum: None,
    })?;
    writer.write_all(b"four")?;
    Ok(Value::Null)
}

fn blob_transfer_grants_handler(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let (created, mut writer) = ctx.blobs().create_writer(BlobCreateRequest {
        storage_class: Default::default(),
        file_name: Some("browser.txt".to_string()),
        content_type: Some("text/plain".to_string()),
        expected_size_bytes: Some(7),
        expected_checksum: None,
    })?;
    let upload =
        ctx.blobs()
            .create_upload_grant(created.blob.clone(), created.revision, Some(120))?;
    writer.write_all(b"browser")?;
    let completed = writer.finish()?;
    let committed = ctx.blobs().commit(BlobCommitRequest {
        blob: completed.blob,
        expected_revision: completed.revision,
    })?;
    let download = ctx
        .blobs()
        .create_download_grant(committed.blob, committed.revision, None)?;
    Ok(json!({ "upload": upload, "download": download }))
}

fn http_handler(_ctx: PluginContext, _request: Request) -> Result<Response> {
    Response::ok().json(serde_json::json!({ "ok": true }))
}

fn hook_handler(
    _ctx: PluginContext,
    _operation: OperationInvocation,
) -> Result<OperationHookResponse> {
    Ok(OperationHookResponse::default())
}

fn event_handler(_ctx: PluginContext, _event: EventEnvelope) -> Result<()> {
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectionFixtureConfig {
    identity: String,
}

fn matching_connection_handler(ctx: PluginContext, payload: Value) -> Result<Value> {
    let connection: WorkflowManagedResourceRef =
        serde_json::from_value(payload["connection"].clone())
            .map_err(|error| Error::bad_request("invalid_connection_test", error.to_string()))?;
    let config = ctx
        .connections()
        .try_get_matching_config::<ConnectionFixtureConfig>(
            connection,
            "sample.mail:outbound",
            "http",
            |error| Error::bad_request("invalid_fixture_config", error.to_string()),
        )?;
    Ok(json!({"identity": config.map(|config| config.identity)}))
}

#[test]
fn managed_connection_match_requires_type_and_transport_before_config_decode() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.command("test.connection-match", matching_connection_handler);
    let pid = "11111111-2222-4333-8444-555555555555";
    let invoke = |id: &str| {
        runtime.invoke(
            "sample.mail",
            "1.0.0",
            &registry,
            GuestInvocation::Command {
                key: "test.connection-match".into(),
                payload: json!({"connection": {"kind": "connection", "id": id}}),
            },
        )
    };
    let missing = invoke(pid);
    assert!(missing.ok, "{missing:?}");
    assert!(
        matches!(missing.value, Some(GuestInvocationValue::Json(ref value)) if value == &json!({"identity": null}))
    );

    let mut managed = ManagedConnection {
        pid: pid.into(),
        profile_key: "sample".into(),
        resource_type: "other.mail:outbound".into(),
        transport: "http".into(),
        config: json!({"unexpected": true}),
    };
    runtime.register_managed_connection(managed.clone());
    let wrong_owner_type = invoke(pid);
    assert!(wrong_owner_type.ok, "{wrong_owner_type:?}");
    assert!(
        matches!(wrong_owner_type.value, Some(GuestInvocationValue::Json(ref value)) if value == &json!({"identity": null}))
    );

    managed.resource_type = "sample.mail:outbound".into();
    managed.transport = "smtp".into();
    runtime.register_managed_connection(managed.clone());
    let wrong_transport = invoke(pid);
    assert!(wrong_transport.ok, "{wrong_transport:?}");
    assert!(
        matches!(wrong_transport.value, Some(GuestInvocationValue::Json(ref value)) if value == &json!({"identity": null}))
    );

    managed.transport = "http".into();
    runtime.register_managed_connection(managed.clone());
    let malformed = invoke(pid);
    assert!(!malformed.ok, "{malformed:?}");
    assert_eq!(
        malformed.error.as_ref().map(|error| error.code.as_str()),
        Some("invalid_fixture_config")
    );

    managed.config = json!({"identity": "host-managed"});
    runtime.register_managed_connection(managed);
    let accepted = invoke(pid);
    assert!(accepted.ok, "{accepted:?}");
    assert!(
        matches!(accepted.value, Some(GuestInvocationValue::Json(ref value)) if value == &json!({"identity": "host-managed"}))
    );

    let invalid = invoke(" ");
    assert!(!invalid.ok, "{invalid:?}");
    assert_eq!(
        invalid.error.as_ref().map(|error| error.code.as_str()),
        Some("invalid_connection_reference")
    );
    assert!(runtime.http_requests().is_empty());
    assert!(runtime.smtp_requests().is_empty());
}

#[test]
fn event_subscription_dispatches_an_explicit_unit_response() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.on_event(
        "sample-subscription",
        BackendEventTarget::new("sample.source", "sample.changed"),
        10,
        event_handler,
    );

    let response = runtime.invoke(
        "sample.listener",
        "1.0.0",
        &registry,
        GuestInvocation::EventSubscription {
            registration_key: "sample-subscription".to_string(),
            event: EventEnvelope {
                id: "evt-1".to_string(),
                source_plugin: "sample.source".to_string(),
                event: "sample.changed".to_string(),
                payload: serde_json::json!({ "id": "REC-001" }),
                correlation_id: "corr-1".to_string(),
                origin: None,
                causation_id: None,
                hop_count: 0,
            },
        },
    );

    assert!(response.ok, "event handler response should be successful");
    assert!(matches!(
        response.value.as_ref(),
        Some(GuestInvocationValue::Unit(_))
    ));

    let encoded = serde_json::to_value(&response).expect("response should serialize");
    assert_eq!(encoded["value"]["kind"], "unit");
    assert_eq!(encoded["value"]["value"], serde_json::json!({}));
}

#[test]
fn standard_primitives_are_public_and_hookable_without_opt_in() {
    let mut registry = PluginRegistry::new();
    registry
        .entity::<SampleEntity>()
        .route(Method::Get, "/sample", http_handler)
        .command("sample.run", value_handler)
        .query("sample.read", value_handler)
        .provider_point(
            "sample.provider",
            BackendContractDefinition::new("sample.provider", "1.0.0"),
            true,
        )
        .event("sample.changed")
        .job("sample.job", value_handler)
        .before_operation(
            "sample-hook",
            Operations::entity("sample.owner", "sample", "update"),
            10,
            hook_handler,
        );

    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();

    let entity = descriptor
        .entities
        .iter()
        .find(|entity| entity.key == "sample")
        .expect("sample entity descriptor");
    assert_eq!(entity.access.visibility, ExtensionVisibility::Public);
    assert!(entity.operation_access.is_empty());
    assert_eq!(
        EntityDescriptor::STANDARD_OPERATIONS,
        ["create", "update", "delete", "get", "list", "import", "export"]
    );

    assert_eq!(
        descriptor.routes[0].access.visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        descriptor.commands[0].access.visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        descriptor.queries[0].access.visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        descriptor.provider_points[0].access.visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        descriptor.provider_points[0].contract,
        BackendContractDefinition::new("sample.provider", "1.0.0")
    );
    assert_eq!(
        descriptor.events[0].access.visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        descriptor.jobs[0].access.visibility,
        ExtensionVisibility::Public
    );

    let hook = descriptor
        .operation_hooks
        .iter()
        .find(|hook| hook.key == "sample-hook")
        .expect("operation hook descriptor");
    assert_eq!(hook.target.surface, BackendSurface::Entity);
    assert_eq!(hook.target.operation, "update");
    assert_eq!(hook.phases, vec![BackendOperationPhase::Before]);
}

#[test]
fn explicit_provider_contracts_are_emitted_by_the_registry() {
    let mut registry = PluginRegistry::new();
    registry
        .provider_point(
            "sample.renderer",
            BackendContractDefinition::new("sample.render-contract", "2.1.0"),
            false,
        )
        .provide(
            "sample.renderer.default",
            ProviderTarget::new("sample.owner", "sample.renderer"),
            BackendContractRequirement::new("sample.render-contract", "^2.0.0"),
            100,
            value_handler,
        );

    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();
    assert_eq!(descriptor.provider_points[0].contract.version, "2.1.0");
    assert_eq!(
        descriptor.provider_contributions[0].contract.version,
        "^2.0.0"
    );
}

#[test]
fn provider_capability_targets_are_emitted_without_concrete_plugin_identity() {
    let mut registry = PluginRegistry::new();
    registry.provide(
        "sample.renderer.contribution",
        ProviderTarget::capability("sample.renderer", true),
        BackendContractRequirement::new("sample.render-contract", "^2.0.0"),
        100,
        value_handler,
    );

    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();
    let target = &descriptor.provider_contributions[0].target;
    assert!(target.plugin.is_empty());
    assert_eq!(target.provider, "sample.renderer");
    assert!(target
        .target_capability()
        .is_some_and(|value| value.required));
}

#[test]
fn provider_clients_decode_single_and_multiple_results_separately() {
    let runtime = TestRuntime::new();
    runtime.register_cross_result(
        "provider",
        "sample.providers",
        "sample.primary",
        serde_json::json!([{ "selected": true }]),
    );
    runtime.register_cross_result(
        "provider",
        "sample.providers",
        "sample.enrichers",
        serde_json::json!([{ "id": 1 }, { "id": 2 }]),
    );

    let mut registry = PluginRegistry::new();
    registry
        .command("test.single-provider", single_provider_handler)
        .command("test.multiple-providers", multiple_provider_handler);

    let single = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.single-provider".to_string(),
            payload: Value::Null,
        },
    );
    assert!(single.ok);
    assert_eq!(
        single.value,
        Some(GuestInvocationValue::Json(
            serde_json::json!({ "selected": true })
        ))
    );

    let multiple = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.multiple-providers".to_string(),
            payload: Value::Null,
        },
    );
    assert!(multiple.ok);
    assert_eq!(
        multiple.value,
        Some(GuestInvocationValue::Json(
            serde_json::json!([{ "id": 1 }, { "id": 2 }])
        ))
    );
}

#[test]
fn provider_test_runtime_dispatches_exact_payloads_without_changing_default_results() {
    let runtime = TestRuntime::new();
    runtime.register_cross_result(
        "provider",
        "sample.providers",
        "sample.enrichers",
        json!([{"result":"default"}]),
    );
    runtime.register_provider_result_for_payload(
        "sample.providers",
        "sample.enrichers",
        &json!({"request":true}),
        json!([{"result":"specific"}]),
    );
    let mut registry = PluginRegistry::new();
    registry.command("test.multiple-providers", multiple_provider_handler);
    let response = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.multiple-providers".into(),
            payload: Value::Null,
        },
    );
    assert!(response.ok, "provider fixture failed: {:?}", response.error);
    assert_eq!(
        response.value,
        Some(GuestInvocationValue::Json(json!([{"result":"specific"}])))
    );
}

#[test]
fn native_test_runtime_supports_object_reads_and_writes() {
    let runtime = TestRuntime::new();
    runtime.register_object_read_result("runtime", "status", json!({ "state": "ready" }));
    runtime.register_object_write_result("runtime", "refresh", json!({ "accepted": true }));

    let mut registry = PluginRegistry::new();
    registry.command("test.objects", object_client_handler);

    let response = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.objects".to_string(),
            payload: Value::Null,
        },
    );

    assert!(response.ok);
    assert_eq!(
        response.value,
        Some(GuestInvocationValue::Json(json!({
            "before": { "state": "ready" },
            "updated": { "accepted": true }
        })))
    );
}

#[test]
fn native_test_runtime_supports_blob_control_lifecycle() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.command("test.blob-create", blob_create_handler);
    registry.command("test.blob-commit-delete", blob_commit_delete_handler);

    let created_response = runtime.invoke(
        "sample.documents",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.blob-create".to_string(),
            payload: Value::Null,
        },
    );

    assert!(
        created_response.ok,
        "blob create should succeed: {created_response:#?}"
    );
    let Some(GuestInvocationValue::Json(created_value)) = created_response.value else {
        panic!("expected JSON blob lifecycle response");
    };
    let created: BlobMetadata = serde_json::from_value(
        created_value
            .get("created")
            .cloned()
            .expect("created metadata"),
    )
    .expect("decode created blob metadata");
    assert_eq!(
        created_value
            .pointer("/created/state")
            .and_then(Value::as_str),
        Some("pending")
    );
    assert_eq!(
        created_value
            .pointer("/stat/revision")
            .and_then(Value::as_i64),
        Some(1)
    );
    assert!(!created.content_complete);

    let completed = runtime.complete_blob_content(&created.blob, 0, None);
    let committed_response = runtime.invoke(
        "sample.documents",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.blob-commit-delete".to_string(),
            payload: serde_json::to_value(BlobCommitRequest {
                blob: created.blob,
                expected_revision: completed.revision,
            })
            .expect("encode commit request"),
        },
    );
    assert!(
        committed_response.ok,
        "blob commit/delete should succeed: {committed_response:#?}"
    );
    let Some(GuestInvocationValue::Json(value)) = committed_response.value else {
        panic!("expected JSON blob commit/delete response");
    };
    assert_eq!(
        value.pointer("/committed/state").and_then(Value::as_str),
        Some("committed")
    );
    assert_eq!(
        value.pointer("/deleted/state").and_then(Value::as_str),
        Some("deleted")
    );
    assert_eq!(
        value.pointer("/deleted/revision").and_then(Value::as_i64),
        Some(4)
    );
}

#[test]
fn native_test_runtime_streams_blob_content_end_to_end() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.command("test.blob-stream-roundtrip", blob_stream_roundtrip_handler);

    let response = runtime.invoke(
        "sample.documents",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.blob-stream-roundtrip".to_string(),
            payload: Value::Null,
        },
    );

    assert!(response.ok, "blob round trip failed: {response:#?}");
    let Some(GuestInvocationValue::Json(value)) = response.value else {
        panic!("expected blob round-trip JSON");
    };
    assert_eq!(value["completedRevision"], json!(2));
    assert_eq!(value["committedRevision"], json!(3));
    assert_eq!(value["readBytes"], json!(55));
    assert_eq!(
        value["content"],
        json!("Plugmatica blob streaming crosses several reader chunks")
    );
}

#[test]
fn native_test_runtime_rejects_writes_above_declared_size() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.command(
        "test.blob-stream-size-violation",
        blob_stream_size_violation_handler,
    );

    let response = runtime.invoke(
        "sample.documents",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.blob-stream-size-violation".to_string(),
            payload: Value::Null,
        },
    );

    assert!(!response.ok);
    assert_eq!(
        response.error.as_ref().map(|error| error.code.as_str()),
        Some("blob_stream_size_exceeded")
    );
}

#[test]
fn native_test_runtime_returns_browser_transfer_grants() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.command("test.blob-transfer-grants", blob_transfer_grants_handler);

    let response = runtime.invoke(
        "sample.documents",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.blob-transfer-grants".to_string(),
            payload: Value::Null,
        },
    );

    assert!(response.ok, "transfer grants failed: {response:#?}");
    let Some(GuestInvocationValue::Json(value)) = response.value else {
        panic!("expected transfer grant JSON");
    };
    assert_eq!(value.pointer("/upload/operation"), Some(&json!("upload")));
    assert_eq!(
        value.pointer("/download/operation"),
        Some(&json!("download"))
    );
    assert!(value
        .pointer("/download/urlPath")
        .and_then(Value::as_str)
        .is_some_and(|path| path.starts_with("/api/runtime/blobs/transfers/")));
}

#[test]
fn reference_sftp_importer_streams_remote_content_to_blob_response() {
    let runtime = TestRuntime::new();
    let list_request = OutboundSftpRequest {
        connection: WorkflowManagedResourceRef {
            kind: WorkflowManagedResourceKind::Connection,
            id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
        },
        operation: OutboundSftpOperation::List {
            path: "/inbox".to_string(),
        },
    };
    runtime.register_sftp_response(
        list_request,
        OutboundSftpResponse {
            entries: vec![SftpEntry {
                path: "/inbox/customers.ndjson".to_string(),
                kind: "file".to_string(),
                size_bytes: Some(42),
                modified_at: None,
            }],
            ..Default::default()
        },
    );
    let download_request = OutboundSftpRequest {
        connection: WorkflowManagedResourceRef {
            kind: WorkflowManagedResourceKind::Connection,
            id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
        },
        operation: OutboundSftpOperation::Download {
            path: "/inbox/customers.ndjson".to_string(),
            file_name: Some("customers.ndjson".to_string()),
        },
    };
    runtime.register_sftp_response(
        download_request,
        OutboundSftpResponse {
            blob: Some(BlobMetadata {
                blob: BlobRef::parse("sftp-import-blob").unwrap(),
                owner: BlobOwner {
                    plugin: "plugmatica.import-sftp".to_string(),
                    scope: PluginExecutionScope::runtime(),
                },
                state: BlobState::Committed,
                storage_class: plugmatica_protocol::BlobStorageClass::Durable,
                revision: 3,
                file_name: Some("customers.ndjson".to_string()),
                content_type: None,
                expected_size_bytes: None,
                uploaded_bytes: 42,
                content_complete: true,
                checksum: None,
                created_at: "2026-08-25T00:00:00Z".to_string(),
                updated_at: "2026-08-25T00:00:01Z".to_string(),
                committed_at: Some("2026-08-25T00:00:01Z".to_string()),
                deleted_at: None,
                expires_at: None,
            }),
            ..Default::default()
        },
    );
    let mut registry = PluginRegistry::new();
    registry.command("sftp.import", reference_sftp_import_handler);
    let response = runtime.invoke(
        "plugmatica.import-sftp",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "sftp.import".to_string(),
            payload: json!({ "connection": { "kind": "connection", "id": "7c414214-23d3-4cc2-84d5-5362bccd750a" } }),
        },
    );
    assert!(response.ok, "reference SFTP importer failed: {response:#?}");
    assert_eq!(runtime.sftp_requests().len(), 2);
    assert_eq!(
        response.value.as_ref().and_then(|value| match value {
            GuestInvocationValue::Json(value) => value.pointer("/blob/blob"),
            _ => None,
        }),
        Some(&json!("sftp-import-blob"))
    );
}

#[test]
fn custom_backend_operations_are_declared_and_dispatched() {
    let runtime = TestRuntime::new();
    let mut registry = PluginRegistry::new();
    registry.custom_operation("records", "recalculate", custom_surface_handler);
    assert_descriptor_valid(&registry);
    assert_eq!(registry.descriptor().custom_operations.len(), 1);
    let response = runtime.invoke(
        "sample.custom",
        "1.0.0",
        &registry,
        GuestInvocation::Custom {
            surface: "records".to_string(),
            operation: "recalculate".to_string(),
            payload: json!({ "pid": "one" }),
        },
    );
    assert!(response.ok);
    assert_eq!(
        response.value,
        Some(GuestInvocationValue::Json(json!({
            "handled": true,
            "payload": { "pid": "one" }
        })))
    );
}

#[test]
fn single_provider_client_rejects_multiple_host_results() {
    let runtime = TestRuntime::new();
    runtime.register_cross_result(
        "provider",
        "sample.providers",
        "sample.primary",
        serde_json::json!([{ "id": 1 }, { "id": 2 }]),
    );
    let mut registry = PluginRegistry::new();
    registry.command("test.single-provider", single_provider_handler);

    let response = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.single-provider".to_string(),
            payload: Value::Null,
        },
    );

    assert!(!response.ok);
    assert!(response
        .error
        .as_ref()
        .is_some_and(|error| error.message.contains("returned 2 contributions")));
}

#[test]
fn secret_fields_are_split_from_ordinary_entity_json() {
    let entity = SampleEntity {
        id: PluginId::new(),
        code: "ABC".to_string(),
        private_note: Some("private".to_string()),
        token: Some("do-not-project".to_string()),
    };

    let (data, secrets) = entity
        .split_for_storage()
        .expect("entity should split for storage");

    assert_eq!(data.get("code").and_then(Value::as_str), Some("ABC"));
    assert_eq!(
        data.get("privateNote").and_then(Value::as_str),
        Some("private")
    );
    assert!(data.get("token").is_none());
    assert_eq!(
        secrets.get("token").and_then(Value::as_str),
        Some("do-not-project")
    );

    let descriptor = SampleEntity::descriptor();
    let private_note = descriptor
        .field("privateNote")
        .expect("private note descriptor");
    assert_eq!(private_note.access.sensitivity, FieldSensitivity::Sensitive);
    assert_eq!(
        private_note.access.read_capability.as_deref(),
        Some("sample.private.read")
    );

    let token = descriptor.field("token").expect("token descriptor");
    assert_eq!(token.access.sensitivity, FieldSensitivity::Secret);
}
#[test]
fn entity_derive_emits_explicit_field_lifecycle_metadata() {
    let descriptor = RenamedSampleEntity::descriptor();
    let tax_number = descriptor
        .field("tax_number")
        .expect("renamed field descriptor");

    assert_eq!(tax_number.rename_from.as_deref(), Some("vat_number"));
    assert_eq!(descriptor.removed_fields.len(), 1);
    assert_eq!(descriptor.removed_fields[0].name, "obsolete");
}

#[test]
fn entity_derive_uses_serde_name_for_raw_identifiers() {
    let descriptor = RawIdentifierSampleEntity::descriptor();
    let field = descriptor
        .field("type")
        .expect("raw identifier should be exposed using its serde field name");
    assert!(field.indexed);
    assert!(descriptor.field("r#type").is_none());

    let entity = RawIdentifierSampleEntity {
        id: PluginId::new(),
        r#type: "msa".to_string(),
    };
    let (data, secrets) = entity
        .split_for_storage()
        .expect("raw identifier entity should serialize");
    assert!(secrets.is_empty());
    assert_eq!(data.get("type").and_then(Value::as_str), Some("msa"));
    assert!(data.get("r#type").is_none());
}

#[test]
fn entity_derive_recognises_required_and_optional_blob_refs() {
    let descriptor = BlobBackedSampleEntity::descriptor();
    let content = descriptor.field("content").expect("content field");
    let preview = descriptor.field("preview").expect("preview field");

    assert_eq!(content.kind, EntityFieldKind::BlobRef);
    assert!(!content.nullable);
    assert_eq!(preview.kind, EntityFieldKind::BlobRef);
    assert!(preview.nullable);

    let entity = BlobBackedSampleEntity {
        id: PluginId::new(),
        content: BlobRef::parse("blob-content-1").expect("content blob ref"),
        preview: Some(BlobRef::parse("blob-preview-1").expect("preview blob ref")),
    };
    let (data, secrets) = entity
        .split_for_storage()
        .expect("blob-backed entity should serialize");

    assert!(secrets.is_empty());
    assert_eq!(
        data.get("content").and_then(Value::as_str),
        Some("blob-content-1")
    );
    assert_eq!(
        data.get("preview").and_then(Value::as_str),
        Some("blob-preview-1")
    );
}

#[test]
fn entity_derive_emits_semantic_entity_reference_target() {
    let descriptor = SemanticReferenceSample::descriptor();
    let customer = descriptor
        .field("customer")
        .expect("customer reference field");
    assert_eq!(customer.kind, EntityFieldKind::EntityRef);
    assert_eq!(
        customer.entity_ref.as_ref(),
        Some(&EntityRefTarget::new("plugmatica.customer", "customer"))
    );
    let value = SemanticReferenceSample {
        id: PluginId::new(),
        customer: EntityRef::new("plugmatica.customer", "customer", "customer-1")
            .expect("valid semantic reference"),
    };
    let (data, secrets) = value
        .split_for_storage()
        .expect("serialize reference entity");
    assert!(secrets.is_empty());
    assert_eq!(data["customer"]["plugin"], "plugmatica.customer");
}

#[test]
fn invalid_manual_access_policy_is_rejected_by_descriptor_validation() {
    let mut registry = PluginRegistry::new();
    registry.command_with_access(
        "sample.invalid",
        AccessPolicy {
            visibility: ExtensionVisibility::Public,
            capability: Some("sample.invalid.use".to_string()),
            required_scope: None,
        },
        value_handler,
    );

    let descriptor = registry.descriptor();
    assert!(descriptor
        .validation_errors
        .iter()
        .any(|error| error.contains("capability is only valid for protected visibility")));
}

#[test]
fn explicit_restriction_changes_only_the_selected_operation() {
    let mut registry = PluginRegistry::new();
    registry
        .entity::<SampleEntity>()
        .restrict_entity_operation::<SampleEntity>("delete", AccessPolicy::internal());

    let descriptor = registry.descriptor();
    let entity = descriptor
        .entities
        .iter()
        .find(|entity| entity.key == "sample")
        .expect("sample entity descriptor");

    assert_eq!(
        entity.operation_policy("create").visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        entity.operation_policy("update").visibility,
        ExtensionVisibility::Public
    );
    assert_eq!(
        entity.operation_policy("delete").visibility,
        ExtensionVisibility::Internal
    );
}

#[test]
fn complete_entity_access_profile_matches_legacy_effective_policies() {
    let read = AccessPolicy::public().requiring_scope("sample.read");
    let mut legacy = PluginRegistry::new();
    legacy.entity::<SampleEntity>();
    for operation in ["get", "list", "export"] {
        legacy.restrict_entity_operation::<SampleEntity>(operation, read.clone());
    }
    for operation in ["create", "update", "delete", "import"] {
        legacy.restrict_entity_operation::<SampleEntity>(operation, AccessPolicy::internal());
    }

    let mut migrated = PluginRegistry::new();
    migrated.entity_with_access::<SampleEntity>(EntityAccessProfile::internal().read(read));
    assert_eq!(legacy.descriptor().entities, migrated.descriptor().entities);

    let mut explicit = PluginRegistry::new();
    explicit.entity_with_access::<SampleEntity>(EntityAccessProfile::internal().for_operation(
        EntityOperation::Export,
        AccessPolicy::protected("sample.export"),
    ));
    let descriptor = explicit.descriptor();
    let entity = &descriptor.entities[0];
    for operation in ["create", "update", "delete", "get", "list", "import"] {
        assert_eq!(
            entity.operation_policy(operation),
            &AccessPolicy::internal()
        );
    }
    assert_eq!(
        entity.operation_policy("export"),
        &AccessPolicy::protected("sample.export"),
    );
    assert!(descriptor.current_contract_errors().is_empty());

    // Explicit overrides are preserved even when they equal schema access.
    // Otherwise a migrated descriptor would fail the host's contract-diff check.
    let mut previous_internal = PluginRegistry::new();
    previous_internal.entity::<InternalSampleEntity>();
    for operation in [
        "create", "update", "delete", "get", "list", "import", "export",
    ] {
        previous_internal
            .restrict_entity_operation::<InternalSampleEntity>(operation, AccessPolicy::internal());
    }
    let mut migrated_internal = PluginRegistry::new();
    migrated_internal.entity_with_access::<InternalSampleEntity>(EntityAccessProfile::internal());
    assert_eq!(
        previous_internal.descriptor().entities,
        migrated_internal.descriptor().entities,
    );
    let mut schema_default = PluginRegistry::new();
    schema_default.entity_with_access::<InternalSampleEntity>(EntityAccessProfile::inherit());
    assert_eq!(
        schema_default.descriptor().entities[0],
        InternalSampleEntity::descriptor()
    );

    let mut explicitly_public = PluginRegistry::new();
    explicitly_public.entity_with_access::<SampleEntity>(EntityAccessProfile::inherit());
    assert_eq!(
        explicitly_public.descriptor().entities[0],
        SampleEntity::descriptor(),
    );
}

#[test]
fn workflow_client_executes_enqueues_and_polls() {
    let runtime = TestRuntime::new();
    runtime.register_workflow_result("documents.reindex", json!({ "accepted": true }));
    let mut registry = PluginRegistry::new();
    registry
        .command("test.workflow", workflow_client_handler)
        .command("test.workflow-get", workflow_get_handler);

    let response = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.workflow".to_string(),
            payload: json!({ "document": "doc-1" }),
        },
    );
    assert!(response.ok, "workflow calls should succeed: {response:?}");
    let Some(GuestInvocationValue::Json(value)) = response.value else {
        panic!("workflow handler must return JSON");
    };
    assert_eq!(value["sync"], json!({ "accepted": true }));
    assert_eq!(value["queued"]["status"], "pending");
    assert_eq!(value["pending"]["status"], "pending");
    let execution_id = value["queued"]["executionId"]
        .as_str()
        .expect("queued execution ID")
        .to_string();

    runtime.complete_workflow_success(&execution_id, json!({ "indexed": 1 }));
    let response = runtime.invoke(
        "sample.consumer",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.workflow-get".to_string(),
            payload: json!({ "executionId": execution_id }),
        },
    );
    let Some(GuestInvocationValue::Json(value)) = response.value else {
        panic!("workflow status handler must return JSON");
    };
    assert_eq!(value["status"], "succeeded");
    assert_eq!(value["output"], json!({ "indexed": 1 }));
}

#[test]
fn native_test_runtime_mocks_and_records_outbound_http() {
    let runtime = TestRuntime::new();
    runtime.register_http_response(
        "GET",
        "https://api.example.com/status",
        OutboundHttpResponse {
            status: 200,
            headers: Default::default(),
            body: OutboundHttpResponseBody::Json {
                value: json!({ "ready": true }),
            },
            final_url: "https://api.example.com/status".to_string(),
            redirects: Vec::new(),
        },
    );
    let mut registry = PluginRegistry::new();
    registry.command("test.outbound-http", outbound_http_client_handler);
    let request = OutboundHttpRequest {
        method: "GET".to_string(),
        url: "https://api.example.com/status".to_string(),
        ..Default::default()
    };
    let response = runtime.invoke(
        "sample.connector",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.outbound-http".to_string(),
            payload: serde_json::to_value(request).unwrap(),
        },
    );
    assert!(response.ok, "HTTP mock failed: {response:?}");
    assert_eq!(runtime.http_requests().len(), 1);
    assert_eq!(runtime.http_requests()[0].method, "GET");
}

fn register_test_handler(registry: &mut PluginRegistry) {
    registry
        .entity::<SampleEntity>()
        .restrict_entity_operation::<SampleEntity>("delete", AccessPolicy::internal())
        .command("test.actor-kind", |ctx, _| {
            Ok(json!({ "kind": ctx.actor().kind.as_deref() }))
        });
}

#[test]
fn native_registration_helpers_use_the_production_factory_and_effective_policies() {
    let registry = super::registry_from(register_test_handler);
    super::assert_descriptor_valid(&registry);
    let descriptor = super::descriptor_from(register_test_handler);
    assert_eq!(descriptor.commands.len(), 1);
    super::assert_entity_operation_policy(&descriptor, "sample", "get", &AccessPolicy::public());
    super::assert_entity_operation_policy(
        &descriptor,
        "sample",
        "delete",
        &AccessPolicy::internal(),
    );
}

#[test]
fn native_actor_override_reaches_the_registered_handler() {
    let registry = super::registry_from(register_test_handler);
    let runtime = TestRuntime::new();
    let response = runtime.invoke_as_actor(
        "sample",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.actor-kind".into(),
            payload: json!({}),
        },
        plugmatica_protocol::PluginActor {
            pid: None,
            kind: Some("guest".into()),
            display_name: None,
            scopes: vec![],
        },
    );
    assert_eq!(
        response.value,
        Some(GuestInvocationValue::Json(json!({ "kind": "guest" })))
    );
}

// PDX-02: Exercise the public repository paging contract only at the SDK
// package boundary. Domain metric formulas remain in their owning plugins.
fn seed_entity_pages(ctx: PluginContext, payload: Value) -> Result<Value> {
    let count = payload["count"].as_u64().unwrap_or(0);
    let repo = ctx.data().repository::<SampleEntity>();
    for index in 0..count {
        repo.create(SampleEntity {
            id: PluginId::new(),
            code: if index % 2 == 0 { "even" } else { "odd" }.into(),
            private_note: None,
            token: None,
        })?;
    }
    Ok(json!({"created":count}))
}

fn scan_entity_pages(ctx: PluginContext, payload: Value) -> Result<Value> {
    let repo = ctx.data().repository::<SampleEntity>();
    let mut visited = Vec::<String>::new();
    let mut query = EntityQuery::new().limit(payload["pageSize"].as_u64().unwrap_or(500));
    if let Some(cursor) = payload["afterPid"].as_str() {
        query = query.after_pid(cursor);
    }
    match payload["pagingMode"].as_str() {
        Some("sort") => query = query.sort("code", false),
        Some("offset") => query = query.offset(0),
        Some("countOnly") => query = query.count_only(),
        Some("groupBy") => query = query.group_by("code"),
        _ => {}
    }
    if payload["invalidCount"].as_bool() == Some(true) {
        repo.count(EntityQuery::new().sort("code", false))?;
    }
    let progress = repo.scan_pages(
        query,
        ScanBudget::new(
            payload["maxRows"].as_u64().unwrap_or(50_000),
            payload["maxPages"].as_u64().unwrap_or(100),
        ),
        |rows| {
            visited.extend(rows.iter().map(|row| row.pid.to_string()));
            Ok(())
        },
    )?;
    if payload["requireComplete"].as_bool().unwrap_or(false) {
        progress.require_complete()?;
    }
    let total = repo.count(EntityQuery::new())?;
    let even = repo.count(EntityQuery::new().eq("code", "even")?)?;
    let grouped = repo.group_counts(EntityQuery::new(), "code")?;
    Ok(json!({
        "visited": visited,
        "total": total,
        "even": even,
        "groups": grouped,
        "scanned": progress.scanned,
        "complete": progress.complete,
        "nextAfterPid": progress.next_after_pid,
    }))
}

fn collect_pager_pages(ctx: PluginContext, payload: Value) -> Result<Value> {
    let repo = ctx.data().repository::<SampleEntity>();
    let rows = repo.collect_scanned(
        EntityQuery::new(),
        ScanBudget::new(payload["maxRows"].as_u64().unwrap_or(50_000), 100),
    )?;
    Ok(json!({
        "count":rows.len(),
        "pids": rows.iter().map(|row|row.pid.to_string()).collect::<Vec<_>>()
    }))
}

fn delete_pager_pages(ctx: PluginContext, payload: Value) -> Result<Value> {
    let repo = ctx.data().repository::<SampleEntity>();
    let mut query = EntityQuery::new().limit(500);
    if let Some(cursor) = payload["afterPid"].as_str() {
        query = query.after_pid(cursor);
    }
    if payload["evenOnly"].as_bool() == Some(true) {
        query = query.eq("code", "even")?;
    }
    let progress = repo.delete_scanned_pages(
        query,
        ScanBudget::new(payload["maxRows"].as_u64().unwrap_or(500), 10),
    )?;
    Ok(json!({
        "scanned": progress.scanned,
        "complete": progress.complete,
        "nextAfterPid": progress.next_after_pid,
        "remaining": repo.count(EntityQuery::new())?,
    }))
}

fn delete_pager_entity(ctx: PluginContext, payload: Value) -> Result<Value> {
    let pid = payload["pid"]
        .as_str()
        .ok_or_else(|| Error::bad_request("pid_required", "pid required"))?;
    let repo = ctx.data().repository::<SampleEntity>();
    let row = repo
        .get(pid)?
        .ok_or_else(|| Error::not_found("missing", "missing entity"))?;
    repo.delete(&row)?;
    Ok(Value::Null)
}

fn sdk_pager_registry() -> PluginRegistry {
    let mut registry = PluginRegistry::new();
    registry
        .entity::<SampleEntity>()
        .command("test.seed-pages", seed_entity_pages)
        .command("test.scan-pages", scan_entity_pages)
        .command("test.collect-pages", collect_pager_pages)
        .command("test.delete-page", delete_pager_entity)
        .command("test.delete-matching-pages", delete_pager_pages);
    registry
}

fn invoke_pager(
    runtime: &TestRuntime,
    registry: &PluginRegistry,
    key: &str,
    payload: Value,
) -> Value {
    let response = runtime.invoke(
        "sample.pager",
        "1.0.0",
        registry,
        GuestInvocation::Command {
            key: key.into(),
            payload,
        },
    );
    assert!(response.ok, "{key} failed: {:?}", response.error);
    match response.value {
        Some(GuestInvocationValue::Json(value)) => value,
        other => panic!("expected JSON from {key}, got {other:?}"),
    }
}

#[test]
fn repository_scan_and_counts_are_correct_at_host_page_boundaries() {
    for count in [0, 1, 500, 501, 1203] {
        let runtime = TestRuntime::new();
        let registry = sdk_pager_registry();
        let _ = invoke_pager(
            &runtime,
            &registry,
            "test.seed-pages",
            json!({"count":count}),
        );
        let result = invoke_pager(&runtime, &registry, "test.scan-pages", json!({}));
        assert_eq!(result["total"], count, "total at {count} rows");
        assert_eq!(result["even"], (count + 1) / 2, "filtered count at {count}");
        assert_eq!(result["scanned"], count, "scanned at {count}");
        assert_eq!(result["complete"], true, "completion at {count}");
        assert!(result["nextAfterPid"].is_null());
        let visited = result["visited"].as_array().expect("visited rows");
        assert_eq!(visited.len() as u64, count);
        assert!(
            visited
                .windows(2)
                .all(|pair| pair[0].as_str() < pair[1].as_str()),
            "strict PID ordering: {count}"
        );
        let groups = result["groups"].as_array().expect("group counts");
        assert_eq!(
            groups
                .iter()
                .map(|group| group["count"].as_u64().unwrap())
                .sum::<u64>(),
            count
        );
    }
}

#[test]
fn repository_collect_scanned_is_complete_or_returns_a_conflict() {
    for count in [0_u64, 1, 500, 501, 1203] {
        let runtime = TestRuntime::new();
        let registry = sdk_pager_registry();
        invoke_pager(
            &runtime,
            &registry,
            "test.seed-pages",
            json!({"count":count}),
        );
        let result = invoke_pager(&runtime, &registry, "test.collect-pages", json!({}));
        assert_eq!(result["count"], count);
        let pids = result["pids"].as_array().unwrap();
        assert!(pids
            .windows(2)
            .all(|pair| pair[0].as_str() < pair[1].as_str()));
        if count > 500 {
            let failure = runtime.invoke(
                "sample.pager",
                "1.0.0",
                &registry,
                GuestInvocation::Command {
                    key: "test.collect-pages".into(),
                    payload: json!({"maxRows":500}),
                },
            );
            assert_eq!(
                failure.error.as_ref().map(|e| e.code.as_str()),
                Some("entity_scan_incomplete")
            );
        }
    }
}

#[test]
fn repository_delete_scanned_pages_deletes_all_matches_without_offset_skips() {
    for count in [0_u64, 1, 500, 501, 1203] {
        let runtime = TestRuntime::new();
        let registry = sdk_pager_registry();
        invoke_pager(
            &runtime,
            &registry,
            "test.seed-pages",
            json!({"count":count}),
        );
        let mut cursor = None::<String>;
        let mut deleted = 0;
        loop {
            let result = invoke_pager(
                &runtime,
                &registry,
                "test.delete-matching-pages",
                json!({"afterPid":cursor.as_deref(),"maxRows":500}),
            );
            deleted += result["scanned"].as_u64().unwrap();
            let remaining = result["remaining"].as_u64().unwrap();
            assert_eq!(deleted + remaining, count);
            if result["complete"] == true {
                assert_eq!(remaining, 0);
                assert!(result["nextAfterPid"].is_null());
                break;
            }
            let next = result["nextAfterPid"].as_str().expect("continuation");
            assert!(cursor.as_deref().map_or(true, |previous| next > previous));
            cursor = Some(next.to_owned());
        }
        assert_eq!(deleted, count);
    }

    let runtime = TestRuntime::new();
    let registry = sdk_pager_registry();
    invoke_pager(
        &runtime,
        &registry,
        "test.seed-pages",
        json!({"count":1001}),
    );
    let first = invoke_pager(
        &runtime,
        &registry,
        "test.delete-matching-pages",
        json!({"maxRows":500,"evenOnly":true}),
    );
    assert_eq!(first["scanned"], 500);
    assert_eq!(first["remaining"], 501);
    assert_eq!(first["complete"], false);
    let last = invoke_pager(
        &runtime,
        &registry,
        "test.delete-matching-pages",
        json!({"afterPid":first["nextAfterPid"],"evenOnly":true}),
    );
    assert_eq!(last["scanned"], 1);
    assert_eq!(last["remaining"], 500);
    assert_eq!(last["complete"], true);
}

#[test]
fn repository_scan_budget_reports_incomplete_and_resumes_without_overcounting() {
    let runtime = TestRuntime::new();
    let registry = sdk_pager_registry();
    invoke_pager(
        &runtime,
        &registry,
        "test.seed-pages",
        json!({"count": 501}),
    );
    let first = invoke_pager(
        &runtime,
        &registry,
        "test.scan-pages",
        json!({"maxRows":500}),
    );
    assert_eq!(first["scanned"], 500);
    assert_eq!(first["complete"], false);
    let cursor = first["nextAfterPid"].as_str().expect("continuation");
    let second = invoke_pager(
        &runtime,
        &registry,
        "test.scan-pages",
        json!({"afterPid":cursor}),
    );
    assert_eq!(second["scanned"], 1);
    assert_eq!(second["complete"], true);
    assert_ne!(first["visited"][499], second["visited"][0]);
    let error = runtime.invoke(
        "sample.pager",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "test.scan-pages".into(),
            payload: json!({"maxRows":500,"requireComplete":true}),
        },
    );
    assert!(!error.ok);
    assert_eq!(
        error.error.as_ref().map(|error| error.code.as_str()),
        Some("entity_scan_incomplete")
    );
    assert_eq!(
        error.error.and_then(|error| error.details).unwrap()["scanned"],
        500
    );
}

#[test]
fn repository_scan_rejects_invalid_budgets_and_paging_modes() {
    let runtime = TestRuntime::new();
    let registry = sdk_pager_registry();
    for input in [
        json!({"maxRows":0}),
        json!({"maxPages":0}),
        json!({"pageSize":0}),
        json!({"pagingMode":"sort"}),
        json!({"pagingMode":"offset"}),
        json!({"pagingMode":"countOnly"}),
        json!({"pagingMode":"groupBy"}),
        json!({"invalidCount":true}),
    ] {
        let response = runtime.invoke(
            "sample.pager",
            "1.0.0",
            &registry,
            GuestInvocation::Command {
                key: "test.scan-pages".into(),
                payload: input,
            },
        );
        assert!(!response.ok);
        let code = response.error.as_ref().map(|error| error.code.as_str());
        assert!(matches!(
            code,
            Some("invalid_scan_budget" | "invalid_entity_scan_query" | "invalid_entity_query")
        ));
    }
}

#[test]
fn repository_scan_resume_observes_deletions_without_revisiting_prior_pages() {
    let runtime = TestRuntime::new();
    let registry = sdk_pager_registry();
    invoke_pager(&runtime, &registry, "test.seed-pages", json!({"count":501}));
    let snapshot = invoke_pager(&runtime, &registry, "test.scan-pages", json!({}));
    let deleted_pid = snapshot["visited"][500].as_str().unwrap();
    let first = invoke_pager(
        &runtime,
        &registry,
        "test.scan-pages",
        json!({"maxRows":500}),
    );
    let cursor = first["nextAfterPid"].as_str().unwrap();
    invoke_pager(
        &runtime,
        &registry,
        "test.delete-page",
        json!({"pid":deleted_pid}),
    );
    let resumed = invoke_pager(
        &runtime,
        &registry,
        "test.scan-pages",
        json!({"afterPid":cursor}),
    );
    assert_eq!(resumed["scanned"], 0);
    assert_eq!(resumed["complete"], true);
    assert_eq!(resumed["total"], 500);
    // Cursor paging is a live bounded read, not an immutable snapshot.
    assert_eq!(first["scanned"], 500);
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TypedInput {
    record_pid: String,
    label: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TypedResult {
    pid: String,
    label: String,
}

fn typed_record(_ctx: PluginContext, input: TypedInput) -> Result<TypedResult> {
    Ok(TypedResult {
        pid: input.record_pid,
        label: input.label,
    })
}

#[test]
fn typed_operations_dispatch_through_original_host_surfaces() {
    let mut registry = PluginRegistry::new();
    registry
        .command_typed_with_access(
            "typed.command",
            AccessPolicy::internal(),
            TypedOperation::new(typed_record).input_error("domain_input"),
        )
        .query_typed("typed.query", TypedOperation::new(typed_record))
        .job_typed("typed.job", TypedOperation::new(typed_record))
        .provider_point(
            "typed.point",
            BackendContractDefinition::new("typed.point", "1.0.0"),
            false,
        )
        .provide_typed(
            "typed.contribution",
            ProviderTarget::new("sample.typed", "typed.point"),
            BackendContractRequirement::new("typed.point", "^1.0.0"),
            100,
            TypedOperation::new(typed_record),
        );
    assert_descriptor_valid(&registry);
    let runtime = TestRuntime::new();
    let input = json!({"recordPid":"p1", "label":"ready"});
    for invocation in [
        GuestInvocation::Command {
            key: "typed.command".into(),
            payload: input.clone(),
        },
        GuestInvocation::Query {
            key: "typed.query".into(),
            payload: input.clone(),
        },
        GuestInvocation::Job {
            key: "typed.job".into(),
            payload: input.clone(),
        },
        GuestInvocation::ProviderContribution {
            registration_key: "typed.contribution".into(),
            payload: input.clone(),
        },
    ] {
        let response = runtime.invoke("sample.typed", "1.0.0", &registry, invocation);
        assert!(response.ok, "typed dispatch failed: {:?}", response.error);
        assert_eq!(
            response.value,
            Some(GuestInvocationValue::Json(
                json!({"pid":"p1", "label":"ready"})
            ))
        );
    }
    let bad = runtime.invoke(
        "sample.typed",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "typed.command".into(),
            payload: json!({"label":"ready"}),
        },
    );
    assert_eq!(
        bad.error.as_ref().map(|error| error.code.as_str()),
        Some("domain_input")
    );
}

fn echo_http_payload(_ctx: PluginContext, input: Value) -> Result<Value> {
    Ok(input)
}

#[test]
fn http_adapters_preserve_status_path_precedence_and_command_dispatch() {
    use plugmatica_protocol::PluginHttpRequest;
    fn request(path: &str, body: Option<Value>) -> GuestInvocation {
        GuestInvocation::Http {
            request: PluginHttpRequest {
                method: "PUT".into(),
                path: path.into(),
                query: None,
                body,
                headers: Default::default(),
            },
        }
    }
    let mut registry = PluginRegistry::new();
    registry
        .route_value_with_access(
            Method::Put,
            "/records/{recordPid}",
            AccessPolicy::public(),
            HttpInput::BodyWithPath(&[("recordPid", "recordPid")]),
            StatusCode::ACCEPTED,
            echo_http_payload,
        )
        .route_typed_with_access(
            Method::Put,
            "/typed/{recordPid}",
            AccessPolicy::public(),
            HttpInput::BodyWithPath(&[("recordPid", "recordPid")]),
            StatusCode::CREATED,
            typed_record,
        )
        .route_command_with_access(
            Method::Put,
            "/host/{recordPid}",
            AccessPolicy::public(),
            HttpInput::BodyWithPath(&[("recordPid", "recordPid")]),
            StatusCode::OK,
            "record.update",
        );
    assert_descriptor_valid(&registry);
    let runtime = TestRuntime::new();
    runtime.register_cross_result(
        "command",
        "sample.typed",
        "record.update",
        json!({"host":"processed"}),
    );
    let body = json!({"recordPid":"untrusted", "label":"safe"});
    let raw = runtime.invoke(
        "sample.typed",
        "1.0.0",
        &registry,
        request("/records/trusted", Some(body.clone())),
    );
    assert_eq!(
        raw.value,
        Some(GuestInvocationValue::Http(
            plugmatica_protocol::PluginHttpResponse {
                status: 202,
                body: json!({"recordPid":"trusted", "label":"safe"}),
                headers: Default::default(),
            }
        ))
    );
    let typed = runtime.invoke(
        "sample.typed",
        "1.0.0",
        &registry,
        request("/typed/trusted", Some(body.clone())),
    );
    assert_eq!(
        typed.value,
        Some(GuestInvocationValue::Http(
            plugmatica_protocol::PluginHttpResponse {
                status: 201,
                body: json!({"pid":"trusted", "label":"safe"}),
                headers: Default::default(),
            }
        ))
    );
    let through_host = runtime.invoke(
        "sample.typed",
        "1.0.0",
        &registry,
        request("/host/trusted", Some(body)),
    );
    assert_eq!(
        through_host.value,
        Some(GuestInvocationValue::Http(
            plugmatica_protocol::PluginHttpResponse {
                status: 200,
                body: json!({"host":"processed"}),
                headers: Default::default(),
            }
        ))
    );
    let missing = runtime.invoke(
        "sample.typed",
        "1.0.0",
        &registry,
        request("/records/p1", None),
    );
    assert_eq!(
        missing.error.as_ref().map(|error| error.code.as_str()),
        Some("missing_json_body")
    );
}
