use plugmatica_sdk::prelude::*;

#[derive(Deserialize)]
struct RouteQuery { verbose: Option<bool> }
#[derive(Deserialize)]
struct UpdateInput { name: String }

fn update_widget(_ctx: PluginContext, request: Request) -> Result<Response> {
    let widget_pid = request.param("widgetPid")?;
    let query: RouteQuery = request.query()?;
    let input: UpdateInput = request.json()?;
    if input.name.trim().is_empty() {
        return Err(Error::bad_request("widget_name_required", "name is required")
            .details(json!({"field": "name"})));
    }
    Response::ok().json(json!({
        "pid": widget_pid,
        "name": input.name,
        "verbose": query.verbose.unwrap_or(false),
        "requestId": request.header("x-request-id"),
    }))
}

fn rebuild(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({"accepted": true, "input": payload}))
}

fn summary(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({"count": 1, "filter": payload}))
}

fn preview(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({"preview": payload}))
}

// This job has a domain DTO; it still executes through the standard job owner.
// A fixed input error preserves the contract for missing/non-string executionKey.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RebuildIndexInput {
    execution_key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RebuildIndexOutput {
    accepted: bool,
    execution_key: String,
}

fn rebuild_index(_ctx: PluginContext, input: RebuildIndexInput) -> Result<RebuildIndexOutput> {
    Ok(RebuildIndexOutput {
        accepted: true,
        execution_key: input.execution_key,
    })
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .route_with_access(
            Method::Patch,
            "/widgets/{widgetPid}",
            AccessPolicy::public().requiring_scope("widgets.write"),
            update_widget,
        )
        .command_with_access(
            "rebuild",
            AccessPolicy::protected("widgets.admin").requiring_scope("widgets.admin"),
            rebuild,
        )
        .query("summary", summary)
        .custom_operation_with_access(
            "widget_tools",
            "preview",
            AccessPolicy::internal(),
            preview,
        )
        .job_typed_with_access(
            "search.rebuild",
            AccessPolicy::protected("widgets.admin").requiring_scope("widgets.admin"),
            TypedOperation::new(rebuild_index)
                .input_error("execution_key_required")
                .input_message("executionKey is required"),
        )
        .workflow_action(
            WorkflowAction::job(
                "plugmatica.example-operations:action:rebuild-search",
                "Rebuild search index",
                "search.rebuild",
                json!({
                    "type":"object",
                    "properties":{
                        "executionKey":{"type":"string","title":"Execution key"}
                    },
                    "required":["executionKey"],
                    "additionalProperties":false
                }),
                json!({
                    "type":"object",
                    "properties":{
                        "accepted":{"type":"boolean"},
                        "executionKey":{"type":"string"}
                    },
                    "required":["accepted","executionKey"],
                    "additionalProperties":false
                }),
            )
            .description("Durable, retry-safe reference action backed by a plugin job.")
            .category("Operations")
            .idempotent(WorkflowRetryPolicy {
                max_attempts: 3,
                initial_backoff_seconds: 1,
                max_backoff_seconds: 30,
            }),
        );
}
