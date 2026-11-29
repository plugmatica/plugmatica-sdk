use crate::{Error, Result};
use plugmatica_protocol::{
    HostCallRequest, WorkflowEnqueueRequest, WorkflowExecuteRequest, WorkflowExecution,
    WorkflowExecutionGetRequest,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

#[derive(Clone)]
/// Client for invoking workflow host services.
pub struct WorkflowClient {
    pub(crate) _context: crate::PluginContext,
}

impl WorkflowClient {
    /// Execute a trusted host workflow inside the current plugin invocation
    /// transaction. If the workflow fails, the surrounding transaction fails.
    pub fn execute<I, O>(&self, workflow: impl Into<String>, input: &I) -> Result<O>
    where
        I: Serialize + ?Sized,
        O: DeserializeOwned,
    {
        let payload = serde_json::to_value(input)
            .map_err(|error| Error::bad_request("invalid_workflow_payload", error.to_string()))?;
        let response = crate::host_abi::host_call(HostCallRequest::WorkflowExecute {
            request: WorkflowExecuteRequest {
                workflow: workflow.into(),
                payload,
            },
        })?;
        decode_required(response.value, "workflow execution")
    }

    /// Enqueue a trusted host workflow. The execution ID is stable across
    /// worker retries and should be used by providers as an idempotency key.
    pub fn enqueue<I>(&self, workflow: impl Into<String>, input: &I) -> Result<WorkflowExecution>
    where
        I: Serialize + ?Sized,
    {
        let payload = serde_json::to_value(input)
            .map_err(|error| Error::bad_request("invalid_workflow_payload", error.to_string()))?;
        let response = crate::host_abi::host_call(HostCallRequest::WorkflowEnqueue {
            request: WorkflowEnqueueRequest {
                workflow: workflow.into(),
                payload,
            },
        })?;
        decode_required(response.value, "queued workflow execution")
    }

    /// Read a queued execution owned by this plugin in the current scope.
    pub fn get(&self, execution_id: impl Into<String>) -> Result<WorkflowExecution> {
        let response = crate::host_abi::host_call(HostCallRequest::WorkflowExecutionGet {
            request: WorkflowExecutionGetRequest {
                execution_id: execution_id.into(),
            },
        })?;
        decode_required(response.value, "workflow execution status")
    }
}

fn decode_required<T: DeserializeOwned>(value: Option<Value>, label: &str) -> Result<T> {
    let value = value.ok_or_else(|| Error::internal(format!("Host omitted {label}")))?;
    serde_json::from_value(value)
        .map_err(|error| Error::internal(format!("Invalid {label} result: {error}")))
}

#[cfg(test)]
#[path = "../tests/unit/workflow.rs"]
mod tests;
