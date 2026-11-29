use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Current authoring graph schema version.
pub const WORKFLOW_GRAPH_SCHEMA_VERSION: u32 = 1;
/// Maximum bytes accepted for a stable workflow node instance ID.
pub const MAX_WORKFLOW_NODE_ID_BYTES: usize = 128;
/// Maximum bytes accepted for a registered workflow node type ID.
pub const MAX_WORKFLOW_NODE_TYPE_BYTES: usize = 256;

/// Lifecycle state of a logical user-authored workflow.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowDefinitionStatus {
    /// Workflow exists only as an editable draft.
    Draft,
    /// Published workflow is eligible for trigger dispatch.
    Active,
    /// Published workflow is retained but trigger dispatch is disabled.
    Paused,
    /// Workflow is retained for history and cannot be activated directly.
    Archived,
}

/// Kind of a registered workflow node.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeKind {
    /// Entry point that creates a workflow run.
    Trigger,
    /// Executable plugin or platform operation.
    Action,
    /// Core orchestration/control-flow node.
    Logic,
}

/// Editor position metadata. Execution must not depend on this value.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowNodePosition {
    /// Horizontal canvas position.
    pub x: f64,
    /// Vertical canvas position.
    pub y: f64,
}

/// Declarative mapping from workflow context into a node input.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowInputMapping {
    /// Deterministic workflow expression evaluated by the core engine.
    pub expression: String,
}

/// Maximum Unicode scalar count for an optional workflow node author label.
pub const MAX_WORKFLOW_NODE_LABEL_CHARS: usize = 80;

/// One node instance in an authoring graph.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowGraphNode {
    /// Stable node instance identifier within this workflow version.
    pub id: String,
    /// Optional human-readable author label for this node instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Registered node type identifier in `<plugin>:<kind>:<key>` form.
    #[serde(rename = "type")]
    pub node_type: String,
    /// Optional editor-only canvas position.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<WorkflowNodePosition>,
    /// Node-owned declarative configuration.
    #[serde(default)]
    pub config: Value,
    /// Named input mappings evaluated from the run context.
    #[serde(default)]
    pub input_mappings: BTreeMap<String, WorkflowInputMapping>,
}

/// Directed connection between two node instances.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowGraphEdge {
    /// Stable edge identifier within this workflow version.
    pub id: String,
    /// Source node instance identifier.
    pub source: String,
    /// Target node instance identifier.
    pub target: String,
    /// Semantic output handle on the source node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_handle: Option<String>,
    /// Semantic input handle on the target node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_handle: Option<String>,
}

/// Portable, canvas-independent authoring representation of a workflow.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowGraph {
    /// Authoring schema version. V1 requires [`WORKFLOW_GRAPH_SCHEMA_VERSION`].
    pub schema_version: u32,
    /// Workflow node instances.
    pub nodes: Vec<WorkflowGraphNode>,
    /// Directed graph edges.
    pub edges: Vec<WorkflowGraphEdge>,
}

/// Normalize and validate a stable workflow node type identifier.
pub fn normalize_workflow_node_type(value: &str) -> Result<String, String> {
    let value = value.trim().to_ascii_lowercase();
    if value.is_empty() {
        return Err("workflow node type cannot be empty".to_string());
    }
    if value.len() > MAX_WORKFLOW_NODE_TYPE_BYTES {
        return Err(format!(
            "workflow node type cannot exceed {MAX_WORKFLOW_NODE_TYPE_BYTES} bytes"
        ));
    }
    let parts = value.split(':').collect::<Vec<_>>();
    if parts.len() != 3 || parts.iter().any(|part| part.is_empty()) {
        return Err("workflow node type must use '<owner>:<kind>:<key>'".to_string());
    }
    if !matches!(parts[1], "trigger" | "action" | "logic") {
        return Err("workflow node type kind must be trigger, action or logic".to_string());
    }
    for part in parts {
        if !part
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        {
            return Err("workflow node type contains unsupported characters".to_string());
        }
    }
    Ok(value)
}

#[cfg(test)]
#[path = "../tests/unit/workflow_definition.rs"]
mod tests;
