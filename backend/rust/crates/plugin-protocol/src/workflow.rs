use crate::PluginInvocationError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Maximum supported workflow key bytes.
pub const MAX_WORKFLOW_KEY_BYTES: usize = 128;

/// Normalize a stable host-owned workflow key.
///
/// Workflow keys are lowercase, dot-separated identifiers such as
/// `documents.reindex`. Keeping this rule in the shared protocol prevents the
/// manifest, SDK test host and runtime registry from accepting different keys.
pub fn normalize_workflow_key(value: &str) -> Result<String, String> {
    let value = value.trim().to_ascii_lowercase();
    if value.is_empty() {
        return Err("workflow key cannot be empty".to_string());
    }
    if value.len() > MAX_WORKFLOW_KEY_BYTES {
        return Err(format!(
            "workflow key cannot exceed {MAX_WORKFLOW_KEY_BYTES} bytes"
        ));
    }

    for segment in value.split('.') {
        if segment.is_empty() {
            return Err("workflow key contains an empty segment".to_string());
        }
        let mut chars = segment.chars();
        let first = chars.next().expect("non-empty workflow segment");
        if !first.is_ascii_alphanumeric() {
            return Err(
                "workflow key segments must start with an ASCII letter or digit".to_string(),
            );
        }
        if !chars.all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        }) {
            return Err(
                "workflow key may only contain ASCII letters, digits, '.', '-' and '_'".to_string(),
            );
        }
    }

    Ok(value)
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
/// Supported workflow execution status values.
pub enum WorkflowExecutionStatus {
    /// Content exists in a pending, not-yet-committed state.
    Pending,
    /// Selects the processing form of `WorkflowExecutionStatus`.
    Processing,
    /// Selects the retry form of `WorkflowExecutionStatus`.
    Retry,
    /// Execution completed successfully.
    Succeeded,
    /// Execution completed with an error.
    Failed,
}

impl WorkflowExecutionStatus {
    /// Returns str for this value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Processing => "processing",
            Self::Retry => "retry",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for workflow execute.
pub struct WorkflowExecuteRequest {
    /// Workflow key addressed by this contract.
    pub workflow: String,
    /// Structured payload carried by this value.
    pub payload: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for workflow enqueue.
pub struct WorkflowEnqueueRequest {
    /// Workflow key addressed by this contract.
    pub workflow: String,
    /// Structured payload carried by this value.
    pub payload: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for workflow execution get.
pub struct WorkflowExecutionGetRequest {
    /// Execution ID associated with this `WorkflowExecutionGetRequest`.
    pub execution_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of workflow execution.
pub struct WorkflowExecution {
    /// Execution ID associated with this `WorkflowExecution`.
    pub execution_id: String,
    /// Workflow key addressed by this contract.
    pub workflow: String,
    /// Current status of this value.
    pub status: WorkflowExecutionStatus,
    /// Attempts associated with this `WorkflowExecution`.
    pub attempts: u32,
    /// Structured invocation output.
    pub output: Option<Value>,
    /// Structured error information when the operation failed.
    pub error: Option<PluginInvocationError>,
    /// Correlation identifier propagated across related work.
    pub correlation_id: String,
    /// UTC timestamp at which this value was created.
    pub created_at: String,
    /// UTC timestamp at which this value was last updated.
    pub updated_at: String,
    /// Completed at associated with this `WorkflowExecution`.
    pub completed_at: Option<String>,
}

#[cfg(test)]
#[path = "../tests/unit/workflow.rs"]
mod tests;
