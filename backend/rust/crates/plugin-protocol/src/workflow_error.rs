use serde::{Deserialize, Serialize};

/// Stable high-level category for a workflow node execution error.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowErrorCategory {
    /// A bounded workflow mapping or expression could not be resolved.
    Mapping,
    /// A mapped input or produced output did not satisfy its declared contract.
    Validation,
    /// A plugin/core executor reported a node execution failure.
    Execution,
    /// A pinned child workflow failed or returned an invalid contract value.
    Subworkflow,
    /// A workflow safety/resource limit was exceeded.
    Limit,
    /// An explicit author-selected failure such as the core Fail node.
    Explicit,
    /// A core workflow runtime invariant failed while executing a node.
    Runtime,
}

/// Bounded, redacted error value produced by a failed workflow node.
///
/// This is intentionally small and portable. Raw stack traces, provider payloads,
/// secrets and arbitrary host errors must never be copied into this envelope.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowError {
    /// Stable machine-readable failure code.
    pub code: String,
    /// Broad error category suitable for branching/diagnostics.
    pub category: WorkflowErrorCategory,
    /// Bounded human-readable message safe for workflow history and mappings.
    pub message: String,
    /// Graph node instance which produced the error.
    pub source_node_id: String,
    /// Registered workflow node type which produced the error.
    pub source_node_type: String,
    /// Attempt number which produced this envelope, starting at one.
    pub attempt: u32,
    /// Maximum attempts permitted by the pinned node retry policy.
    pub max_attempts: u32,
    /// Whether automatic retry is exhausted for this failure.
    pub retry_exhausted: bool,
    /// Correlation identifier propagated across the workflow family when present.
    #[serde(default)]
    pub correlation_id: Option<String>,
    /// Stable node-run identifier identifying the immediate causal execution.
    pub causation_id: String,
}
