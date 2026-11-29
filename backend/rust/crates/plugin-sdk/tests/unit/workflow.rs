use super::*;
use crate::native_host;
use plugmatica_protocol::{
    HostCallResponse, PluginActor, PluginExecutionScope, PluginInvocationContext,
    WorkflowExecutionStatus,
};
use serde_json::json;

fn context() -> crate::PluginContext {
    crate::PluginContext::new(PluginInvocationContext {
        plugin_key: "plugmatica.test".to_string(),
        plugin_version: "1.0.0".to_string(),
        actor: PluginActor::default(),
        scope: PluginExecutionScope::runtime(),
        invocation_id: "invocation-1".to_string(),
        correlation_id: "correlation-1".to_string(),
        depth: 0,
    })
}

#[test]
fn client_decodes_sync_and_queued_responses() {
    let _host = native_host::install(|request| match request {
        HostCallRequest::WorkflowExecute { request } => {
            assert_eq!(request.workflow, "documents.reindex");
            HostCallResponse::value(json!({ "accepted": true }))
        }
        HostCallRequest::WorkflowEnqueue { request } => {
            assert_eq!(request.payload, json!({ "document": "doc-1" }));
            HostCallResponse::value(json!({
                "executionId": "execution-1",
                "workflow": "documents.reindex",
                "status": "pending",
                "attempts": 0,
                "output": null,
                "error": null,
                "correlationId": "correlation-1",
                "createdAt": "2026-08-25T00:00:00Z",
                "updatedAt": "2026-08-25T00:00:00Z",
                "completedAt": null
            }))
        }
        _ => panic!("unexpected host call"),
    });

    let workflows = context().workflows();
    let output: Value = workflows
        .execute("documents.reindex", &json!({ "document": "doc-1" }))
        .unwrap();
    assert_eq!(output, json!({ "accepted": true }));

    let queued = workflows
        .enqueue("documents.reindex", &json!({ "document": "doc-1" }))
        .unwrap();
    assert_eq!(queued.status, WorkflowExecutionStatus::Pending);
}
