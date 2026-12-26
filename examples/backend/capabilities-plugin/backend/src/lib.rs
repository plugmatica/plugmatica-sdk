use plugmatica_sdk::prelude::*;

fn objects(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let before: Value = ctx.objects().read("runtime", "status", json!({}))?;
    let updated: Value = ctx
        .objects()
        .write("runtime", "refresh", json!({ "force": true }))?;
    Ok(json!({ "before": before, "updated": updated }))
}

fn notification(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let published = ctx.notifications().publish_self(NotificationInput {
        kind: NotificationKind::Success,
        title: "Example notification".into(),
        description: Some(
            "Published through the capability-checked host notification service.".into(),
        ),
        action_label: None,
        action_path: None,
        idempotency_key: Some(format!("example:{}", ctx.invocation_id())),
    })?;
    Ok(json!({ "notificationId": published.id }))
}

fn settings_and_secrets(ctx: PluginContext, _payload: Value) -> Result<Value> {
    ctx.settings().set("batch_size", 250_u32)?;
    let batch_size: Option<u32> = ctx.settings().get("batch_size")?;

    ctx.secrets().set("api_token", "secret-value")?;
    let token: Option<String> = ctx.secrets().get("api_token")?;
    ctx.secrets().delete("api_token")?;
    let deleted: Option<String> = ctx.secrets().get("api_token")?;

    Ok(json!({
        "batchSize": batch_size,
        "tokenPresent": token.is_some(),
        "deleted": deleted.is_none(),
    }))
}

fn user_preferences(ctx: PluginContext, payload: Value) -> Result<Value> {
    #[derive(Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Preferences {
        page_size: u32,
        compact: bool,
    }
    impl Default for Preferences {
        fn default() -> Self {
            Self {
                page_size: 25,
                compact: false,
            }
        }
    }

    let requested_page_size = payload
        .get("pageSize")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or(25);
    let current = ctx
        .user_settings()
        .get_versioned_or_default::<Preferences>("customer.list")?;

    let saved = ctx.user_settings().set_if_revision(
        "customer.list",
        Preferences {
            page_size: requested_page_size,
            compact: current.value.compact,
        },
        current.revision,
    )?;

    Ok(json!({
        "preferences": saved.value,
        "revision": saved.revision,
    }))
}

fn outbound_http(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let response = ctx.http().send(OutboundHttpRequest {
        method: "POST".into(),
        url: "https://api.example.com/items".into(),
        body: OutboundHttpRequestBody::Json {
            value: json!({ "name": "sample" }),
        },
        ..Default::default()
    })?;
    serde_json::to_value(response)
        .map_err(|error| Error::internal(format!("HTTP response is invalid: {error}")))
}

fn outbound_sftp(ctx: PluginContext, payload: Value) -> Result<Value> {
    let connection: WorkflowManagedResourceRef = serde_json::from_value(
        payload
            .get("connection")
            .cloned()
            .ok_or_else(|| Error::bad_request("connection_required", "connection is required"))?,
    )
    .map_err(|error| Error::bad_request("invalid_connection", error.to_string()))?;
    let response = ctx.sftp().execute(OutboundSftpRequest {
        connection,
        operation: OutboundSftpOperation::List {
            path: "/inbox".into(),
        },
    })?;
    serde_json::to_value(response)
        .map_err(|error| Error::internal(format!("SFTP response is invalid: {error}")))
}

fn workflows(ctx: PluginContext, payload: Value) -> Result<Value> {
    let sync: Value = ctx.workflows().execute("documents.reindex", &payload)?;
    let queued = ctx.workflows().enqueue("documents.reindex", &payload)?;
    Ok(json!({ "sync": sync, "queued": queued }))
}

fn workflow_status(ctx: PluginContext, payload: Value) -> Result<Value> {
    let execution_id = payload
        .get("executionId")
        .and_then(Value::as_str)
        .ok_or_else(|| Error::bad_request("execution_id_required", "executionId is required"))?;
    let execution = ctx.workflows().get(execution_id)?;
    serde_json::to_value(execution)
        .map_err(|error| Error::internal(format!("Workflow status is invalid: {error}")))
}

fn platform_event(ctx: PluginContext, payload: Value) -> Result<Value> {
    ctx.events()
        .publish_platform("runtime.example.changed", payload)?;
    ctx.log().info("published runtime.example.changed")?;
    Ok(json!({ "published": true }))
}

fn blob_roundtrip(ctx: PluginContext, _payload: Value) -> Result<Value> {
    let content = b"abc";
    let (_created, mut writer) = ctx.blobs().create_writer(BlobCreateRequest {
        storage_class: BlobStorageClass::Durable,
        file_name: Some("sample.txt".into()),
        content_type: Some("text/plain".into()),
        expected_size_bytes: Some(content.len() as u64),
        expected_checksum: None,
    })?;
    writer.write_all(content)?;
    let completed = writer.finish()?;
    let committed = ctx.blobs().commit(BlobCommitRequest {
        blob: completed.blob.clone(),
        expected_revision: completed.revision,
    })?;
    let download =
        ctx.blobs()
            .create_download_grant(committed.blob.clone(), committed.revision, Some(60))?;

    let mut reader = ctx.blobs().open_reader(committed.blob.clone())?;
    let mut output = [0_u8; 3];
    let read = reader.read(&mut output)?;
    reader.close()?;

    Ok(json!({
        "blob": committed.blob,
        "read": read,
        "content": String::from_utf8_lossy(&output).to_string(),
        "downloadPath": download.url_path,
    }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .command("capabilities.objects", objects)
        .command("capabilities.notification", notification)
        .command("capabilities.settings-secrets", settings_and_secrets)
        .command("capabilities.user-settings", user_preferences)
        .command("capabilities.http", outbound_http)
        .command("capabilities.sftp", outbound_sftp)
        .command("capabilities.workflows", workflows)
        .command("capabilities.workflow-status", workflow_status)
        .command("capabilities.platform-event", platform_event)
        .command("capabilities.blob-roundtrip", blob_roundtrip);
}
