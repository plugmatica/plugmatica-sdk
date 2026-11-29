use crate::{BackendOperationPhase, BackendOperationTarget};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of plugin actor.
pub struct PluginActor {
    /// Persistent entity identifier.
    pub pid: Option<String>,
    /// Kind discriminator for this value.
    pub kind: Option<String>,
    /// Display name associated with this `PluginActor`.
    pub display_name: Option<String>,
    /// Scopes associated with this `PluginActor`.
    pub scopes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of plugin execution scope.
pub struct PluginExecutionScope {
    /// Kind discriminator for this value.
    pub kind: String,
    /// Stable key for this value.
    pub key: String,
}

impl PluginExecutionScope {
    /// Creates the host-runtime execution scope for runtime-owned work.
    pub fn runtime() -> Self {
        Self {
            kind: "runtime".to_string(),
            key: "runtime".to_string(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of plugin invocation context.
pub struct PluginInvocationContext {
    /// Canonical plugin key.
    pub plugin_key: String,
    /// Plugin version associated with this value.
    pub plugin_version: String,
    /// Actor responsible for the invocation.
    pub actor: PluginActor,
    /// Execution or ownership scope associated with this value.
    pub scope: PluginExecutionScope,
    /// Unique identifier for the invocation.
    pub invocation_id: String,
    /// Correlation identifier propagated across related work.
    pub correlation_id: String,
    /// Current nested invocation depth.
    pub depth: u16,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for plugin HTTP.
pub struct PluginHttpRequest {
    /// Normalized HTTP method.
    pub method: String,
    /// Normalized path associated with this value.
    pub path: String,
    /// Query key addressed by this contract.
    pub query: Option<String>,
    /// Request or response body.
    pub body: Option<Value>,
    #[serde(default)]
    /// HTTP headers carried by this value.
    pub headers: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for plugin HTTP.
pub struct PluginHttpResponse {
    /// Current status of this value.
    pub status: u16,
    /// Request or response body.
    pub body: Value,
    #[serde(default)]
    /// HTTP headers carried by this value.
    pub headers: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of event envelope.
pub struct EventEnvelope {
    /// Stable identifier for this value.
    pub id: String,
    /// Source plugin associated with this `EventEnvelope`.
    pub source_plugin: String,
    /// Event key addressed by this contract.
    pub event: String,
    /// Structured payload carried by this value.
    pub payload: Value,
    /// Correlation identifier propagated across related work.
    pub correlation_id: String,
    /// Optional durable origin metadata for audit/correlation.
    #[serde(default)]
    pub origin: Option<Value>,
    /// Identifier for the immediate cause of this event when known.
    #[serde(default)]
    pub causation_id: Option<String>,
    /// Event/workflow chain depth. Root plugin events start at zero.
    #[serde(default)]
    pub hop_count: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of operation invocation.
pub struct OperationInvocation {
    /// Target addressed by this contract.
    pub target: BackendOperationTarget,
    /// Lifecycle phase in which this operation runs.
    pub phase: BackendOperationPhase,
    /// Structured payload carried by this value.
    pub payload: Value,
    /// Result associated with this `OperationInvocation`.
    pub result: Option<Value>,
    /// Structured error information when the operation failed.
    pub error: Option<PluginInvocationError>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for operation hook.
pub struct OperationHookResponse {
    /// JSON merge-patch applied to the operation payload. The host validates
    /// every entity field before applying a cross-plugin patch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload_patch: Option<Value>,

    /// JSON merge-patch applied to the operation result. The host validates
    /// entity result patches and never permits secret fields cross-plugin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_patch: Option<Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported guest invocation values.
pub enum GuestInvocation {
    /// Selects the HTTP form of `GuestInvocation`.
    Http {
        /// Request payload for the operation.
        request: PluginHttpRequest,
    },
    /// Selects the command form of `GuestInvocation`.
    Command {
        /// Stable key for this value.
        key: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Selects the query form of `GuestInvocation`.
    Query {
        /// Stable key for this value.
        key: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Selects the custom form of `GuestInvocation`.
    Custom {
        /// Surface associated with this `GuestInvocation`.
        surface: String,
        /// Operation represented by this value.
        operation: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Selects the provider contribution form of `GuestInvocation`.
    ProviderContribution {
        /// Registration key associated with this `GuestInvocation`.
        registration_key: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Selects the event subscription form of `GuestInvocation`.
    EventSubscription {
        /// Registration key associated with this `GuestInvocation`.
        registration_key: String,
        /// Event key addressed by this contract.
        event: EventEnvelope,
    },
    /// Selects the operation hook form of `GuestInvocation`.
    OperationHook {
        /// Registration key associated with this `GuestInvocation`.
        registration_key: String,
        /// Operation represented by this value.
        operation: OperationInvocation,
    },
    /// Selects the job form of `GuestInvocation`.
    Job {
        /// Stable key for this value.
        key: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for guest invocation.
pub struct GuestInvocationRequest {
    /// Context associated with this `GuestInvocationRequest`.
    pub context: PluginInvocationContext,
    /// Invocation associated with this `GuestInvocationRequest`.
    pub invocation: GuestInvocation,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
/// Supported guest invocation value values.
pub enum GuestInvocationValue {
    /// Selects the HTTP form of `GuestInvocationValue`.
    Http(PluginHttpResponse),
    /// Selects the hook form of `GuestInvocationValue`.
    Hook(OperationHookResponse),
    /// Selects the unit form of `GuestInvocationValue`.
    Unit(GuestUnit),
    /// Selects the JSON form of `GuestInvocationValue`.
    Json(Value),
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
/// Wire-format representation of guest unit.
pub struct GuestUnit {}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for guest invocation.
pub struct GuestInvocationResponse {
    /// Ok associated with this `GuestInvocationResponse`.
    pub ok: bool,
    /// Payload value.
    pub value: Option<GuestInvocationValue>,
    /// Structured error information when the operation failed.
    pub error: Option<PluginInvocationError>,
}

impl GuestInvocationResponse {
    /// Creates a successful guest invocation response containing a payload.
    pub fn success(value: GuestInvocationValue) -> Self {
        Self {
            ok: true,
            value: Some(value),
            error: None,
        }
    }

    /// Creates a successful guest invocation response with no payload.
    pub fn unit() -> Self {
        Self::success(GuestInvocationValue::Unit(GuestUnit {}))
    }

    /// Creates a failed guest invocation response containing the supplied error.
    pub fn failure(error: PluginInvocationError) -> Self {
        Self {
            ok: false,
            value: None,
            error: Some(error),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of plugin invocation error.
pub struct PluginInvocationError {
    /// Code associated with this `PluginInvocationError`.
    pub code: String,
    /// Message associated with this `PluginInvocationError`.
    pub message: String,
    /// Current status of this value.
    pub status: Option<u16>,
    /// Details associated with this `PluginInvocationError`.
    pub details: Option<Value>,
}

#[cfg(test)]
#[path = "../tests/unit/invocation.rs"]
mod tests;
