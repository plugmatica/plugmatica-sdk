//! Standalone Workflow action example: executable contract only, no React/UI definitions.
use plugmatica_sdk::prelude::*;

const NODE_TYPE: &str = "example.workflow-node:action:format-label";

fn format_label(_ctx: PluginContext, payload: Value) -> Result<Value> {
    let prefix = payload
        .get("prefix")
        .and_then(Value::as_str)
        .unwrap_or("Hello, ");
    let name = payload
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| Error::bad_request("name_required", "name must be a string"))?;
    if prefix.len() > 128 || name.trim().is_empty() || name.len() > 256 {
        return Err(Error::bad_request(
            "invalid_label_input",
            "invalid prefix or name",
        ));
    }
    Ok(json!({ "label": format!("{prefix}{name}"), "nameLength": name.chars().count() }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .command_with_access("labels.format", AccessPolicy::internal(), format_label)
        .workflow_action(
            WorkflowAction::command(
                NODE_TYPE,
                "Format label",
                "labels.format",
                json!({
                    "type": "object",
                    "properties": {
                        "prefix": {"type": "string", "title": "Prefix", "maxLength": 128, "default": "Hello, "},
                        "name": {"type": "string", "title": "Name", "minLength": 1, "maxLength": 256}
                    },
                    "required": ["name"],
                    "additionalProperties": false
                }),
                json!({
                    "type": "object",
                    "properties": {
                        "label": {"type": "string"},
                        "nameLength": {"type": "integer"}
                    },
                    "required": ["label", "nameLength"],
                    "additionalProperties": false
                }),
            )
            .description("Format a label using a literal prefix and a mapped name from an upstream node.")
            .category("Examples")
            .icon("Tag")
            .summary(WorkflowNodeSummaryDescriptor {
                fields: vec![WorkflowNodeSummaryField {
                    source: WorkflowNodeSummarySource::Input,
                    path: "name".into(),
                    label: "Name".into(),
                    label_key: None,
                    display: WorkflowNodeSummaryDisplay::Value,
                }],
                required_inputs: true,
            })
            .idempotent(WorkflowRetryPolicy {
                max_attempts: 3,
                initial_backoff_seconds: 1,
                max_backoff_seconds: 10,
            }),
        );
}

pub fn descriptor() -> plugmatica_sdk::__private::plugmatica_protocol::PluginBackendDescriptor {
    let mut registry = PluginRegistry::new();
    register_plugin(&mut registry);
    registry.descriptor()
}
