use crate::{
    BlobCommitRequest, BlobCreateRequest, BlobDeleteRequest, BlobReaderDropRequest,
    BlobReaderOpenRequest, BlobStatRequest, BlobTransferGrantRequest, BlobWriterDropRequest,
    BlobWriterFinishRequest, BlobWriterOpenRequest, OutboundHttpRequest, OutboundSftpRequest,
    OutboundSmtpRequest, PluginExecutionScope, PluginInvocationError, WorkflowEnqueueRequest,
    WorkflowExecuteRequest, WorkflowExecutionGetRequest,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Managed entity list query. PID cursors retain the efficient scan path;
/// ordered UI pages opt into offset paging and optional aggregate metadata.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityQuery {
    /// Filters applied to the query.
    pub filters: Vec<EntityFilter>,
    /// After PID associated with this `EntityQuery`.
    pub after_pid: Option<String>,
    /// Maximum number of records to return.
    pub limit: u64,
    /// Ranges associated with this `EntityQuery`.
    pub ranges: Vec<EntityRange>,
    /// Search constraint applied to the query.
    pub search: Option<EntitySearch>,
    /// Sort clauses applied to the query.
    pub sort: Vec<EntitySort>,
    /// Mutually exclusive with afterPid. Required for custom sort order.
    pub offset: Option<u64>,
    /// Include total associated with this `EntityQuery`.
    pub include_total: bool,
    /// Count only associated with this `EntityQuery`.
    pub count_only: bool,
    /// Group by associated with this `EntityQuery`.
    pub group_by: Option<String>,
}

impl Default for EntityQuery {
    fn default() -> Self {
        Self {
            filters: vec![],
            after_pid: None,
            limit: crate::ENTITY_QUERY_DEFAULT_LIMIT,
            ranges: vec![],
            search: None,
            sort: vec![],
            offset: None,
            include_total: false,
            count_only: false,
            group_by: None,
        }
    }
}

impl EntityQuery {
    /// Extended reads currently belong to the entity owner. Consumers use
    /// that owner's domain queries; ordinary public entity lists are unchanged.
    pub fn has_query_options(&self) -> bool {
        self.filters.iter().any(|filter| {
            !matches!(
                filter.operator,
                EntityFilterOperator::Eq | EntityFilterOperator::In
            )
        }) || !self.ranges.is_empty()
            || self.search.is_some()
            || !self.sort.is_empty()
            || self.offset.is_some()
            || self.include_total
            || self.count_only
            || self.group_by.is_some()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity search.
pub struct EntitySearch {
    /// Field definitions that make up this schema.
    pub fields: Vec<String>,
    /// Text associated with this `EntitySearch`.
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity sort.
pub struct EntitySort {
    /// Field associated with this `EntitySort`.
    pub field: String,
    #[serde(default)]
    /// Descending associated with this `EntitySort`.
    pub descending: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity range.
pub struct EntityRange {
    /// Field associated with this `EntityRange`.
    pub field: String,
    /// Gte associated with this `EntityRange`.
    pub gte: Option<Value>,
    /// Lt associated with this `EntityRange`.
    pub lt: Option<Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity count group.
pub struct EntityCountGroup {
    /// Payload value.
    pub value: Option<String>,
    /// Count associated with this `EntityCountGroup`.
    pub count: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity list metadata.
pub struct EntityListMetadata {
    /// Total number of matching records when known.
    pub total: Option<u64>,
    /// Groups associated with this `EntityListMetadata`.
    pub groups: Vec<EntityCountGroup>,
    /// Next after PID associated with this `EntityListMetadata`.
    pub next_after_pid: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
/// Operator applied by an indexed entity filter.
pub enum EntityFilterOperator {
    /// Exact equality. A legacy non-empty array value retains any-of semantics.
    #[default]
    Eq,
    /// Any-of / SQL `IN`. The filter value must be a non-empty JSON array.
    In,
    /// Case-insensitive substring match for indexed string fields.
    Contains,
    /// Case-insensitive prefix match for indexed string fields.
    StartsWith,
    /// Case-insensitive suffix match for indexed string fields.
    EndsWith,
    /// Strict greater-than comparison.
    Gt,
    /// Strict less-than comparison.
    Lt,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of entity filter.
pub struct EntityFilter {
    /// Field associated with this `EntityFilter`.
    pub field: String,
    /// Filter operator. Omitted wire values preserve historical equality semantics.
    #[serde(default)]
    pub operator: EntityFilterOperator,
    /// Payload value. `in` requires a non-empty JSON array; all other operators
    /// use a scalar value. Legacy `eq` array values continue to mean any-of.
    pub value: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of stored entity wire.
pub struct StoredEntityWire {
    /// Persistent entity identifier.
    pub pid: String,
    /// Schema version used to interpret this value.
    pub schema_version: u32,
    /// Optimistic-concurrency revision.
    pub revision: i64,
    /// Structured payload data.
    pub data: Value,

    /// Only populated when the calling plugin owns the entity. Secret fields
    /// never cross plugin boundaries.
    #[serde(default)]
    pub secrets: BTreeMap<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of stored setting wire.
pub struct StoredSettingWire {
    /// Optimistic-concurrency revision.
    pub revision: i64,
    /// Payload value.
    pub value: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported host call request values.
pub enum HostCallRequest {
    /// Read a host-owned platform object through the capability boundary.
    ///
    /// This is intentionally separate from plugin entities: `resource` names
    /// a host-owned object namespace (for example `plugins`), `operation`
    /// selects a read operation within that namespace (for example `summary`),
    /// and `payload` carries operation-specific input.
    ///
    /// The host MUST authorize this call against the calling plugin's declared
    /// `object_read` capability before executing it.
    ObjectRead {
        /// Resource associated with this `HostCallRequest`.
        resource: String,
        /// Operation represented by this value.
        operation: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Mutate a host-owned platform object through the capability boundary.
    ///
    /// This is intentionally separate from plugin entities. The runtime
    /// resolves `resource` and `operation` through its trusted host-object
    /// registry and MUST authorize the exact operation against the calling
    /// plugin's declared `object_write` capability before executing it.
    ///
    /// Object writes are forbidden from read-only query/provider invocations.
    ObjectWrite {
        /// Resource associated with this `HostCallRequest`.
        resource: String,
        /// Operation represented by this value.
        operation: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Read one enabled managed Connection owned by the calling plugin.
    ///
    /// The input is an opaque managed-resource reference. The host resolves it
    /// in the current execution scope and returns non-secret configuration only.
    ConnectionGet {
        /// Opaque Connection reference to resolve.
        connection: crate::WorkflowManagedResourceRef,
    },
    /// Try to read one enabled managed Connection owned by the calling plugin.
    ///
    /// Unlike `connection_get`, a missing, disabled or foreign-owned Connection returns `null`.
    /// This is intended for capability provider fan-out where each independent provider must be
    /// able to decline an opaque Connection reference without learning another plugin's metadata.
    ConnectionTryGet {
        /// Opaque Connection reference to resolve.
        connection: crate::WorkflowManagedResourceRef,
    },
    /// Create host-owned metadata for a pending blob. Binary content is
    /// transferred through the separate stream ABI, never this JSON call.
    BlobCreate {
        /// Request payload for the operation.
        request: BlobCreateRequest,
    },
    /// Read metadata for a blob owned by the calling plugin in the current
    /// execution scope.
    BlobStat {
        /// Request payload for the operation.
        request: BlobStatRequest,
    },
    /// Commit a fully uploaded pending blob.
    BlobCommit {
        /// Request payload for the operation.
        request: BlobCommitRequest,
    },
    /// Logically delete a blob. Physical provider cleanup is host-owned and
    /// must occur only after the surrounding invocation transaction commits.
    BlobDelete {
        /// Request payload for the operation.
        request: BlobDeleteRequest,
    },
    /// Open an invocation-scoped writer. Only the small handle response uses
    /// JSON; all content uses `blob_writer_write_v1`.
    BlobWriterOpen {
        /// Request payload for the operation.
        request: BlobWriterOpenRequest,
    },
    /// Finalize the writer, upload its staged content through the configured
    /// host storage provider and atomically complete durable blob metadata.
    BlobWriterFinish {
        /// Request payload for the operation.
        request: BlobWriterFinishRequest,
    },
    /// Abandon a writer and remove its host-owned staging file.
    BlobWriterDrop {
        /// Request payload for the operation.
        request: BlobWriterDropRequest,
    },
    /// Open a committed blob for bounded binary reads.
    BlobReaderOpen {
        /// Request payload for the operation.
        request: BlobReaderOpenRequest,
    },
    /// Close an invocation-scoped reader and remove host staging state.
    BlobReaderDrop {
        /// Request payload for the operation.
        request: BlobReaderDropRequest,
    },
    /// Mint an actor-bound, short-lived route for browser upload/download.
    /// Large bytes remain on the host HTTP path and never enter this JSON call.
    BlobTransferGrantCreate {
        /// Request payload for the operation.
        request: BlobTransferGrantRequest,
    },
    /// Execute a capability-checked, host-mediated HTTPS request. Large bodies
    /// are represented by blob references and streamed by the host.
    OutboundHttp {
        /// Request payload for the operation.
        request: OutboundHttpRequest,
    },
    /// Requests entity create through the host/protocol boundary.
    EntityCreate {
        /// Owner-only explicit identity; None keeps normal host allocation.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        requested_pid: Option<String>,
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
        /// Schema version used to interpret this value.
        schema_version: u32,
        /// Structured payload data.
        data: Value,
        /// Secret contracts declared by the plugin.
        secrets: BTreeMap<String, Value>,
    },
    /// Requests entity get through the host/protocol boundary.
    EntityGet {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
        /// Persistent entity identifier.
        pid: String,
    },
    /// Requests entity update through the host/protocol boundary.
    EntityUpdate {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
        /// Persistent entity identifier.
        pid: String,
        /// Revision that must still be current for the operation to proceed.
        expected_revision: i64,
        /// Schema version used to interpret this value.
        schema_version: u32,
        /// Structured payload data.
        data: Value,
        /// Secret contracts declared by the plugin.
        secrets: BTreeMap<String, Value>,
    },
    /// Requests entity delete through the host/protocol boundary.
    EntityDelete {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
        /// Persistent entity identifier.
        pid: String,
        /// Revision that must still be current for the operation to proceed.
        expected_revision: i64,
    },
    /// Requests entity list through the host/protocol boundary.
    EntityList {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
        /// Query key addressed by this contract.
        query: EntityQuery,
    },
    /// Requests event publish through the host/protocol boundary.
    EventPublish {
        /// Event key addressed by this contract.
        event: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Publish a trusted platform-owned event. Unlike `EventPublish`, this
    /// requires an exact `event_emit` capability and an installed host event
    /// definition.
    PlatformEventPublish {
        /// Event key addressed by this contract.
        event: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Requests plugin command through the host/protocol boundary.
    PluginCommand {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Command key addressed by this contract.
        command: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Requests plugin query through the host/protocol boundary.
    PluginQuery {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Query key addressed by this contract.
        query: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Requests plugin custom through the host/protocol boundary.
    PluginCustom {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Surface associated with this `HostCallRequest`.
        surface: String,
        /// Operation represented by this value.
        operation: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Requests provider resolve through the host/protocol boundary.
    ProviderResolve {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Provider key addressed by this contract.
        provider: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Execute an SFTP operation through a trusted native provider and a
    /// host-managed Connection. Paths and operations are authorized by
    /// the manifest before provider dispatch.
    OutboundSftp {
        /// Request payload for the operation.
        request: OutboundSftpRequest,
    },
    /// Send transactional email through the trusted native SMTP transport.
    /// SMTP credentials and server configuration are resolved only by the host.
    OutboundSmtp {
        /// A scoped opaque managed Connection and bounded message payload.
        request: OutboundSmtpRequest,
    },
    /// Resolve a declared variable owned by this plugin in the active execution
    /// scope. The runtime checks the installed descriptor before reading either
    /// ordinary or encrypted storage. Caller cannot select another scope/owner.
    ConfigurationVariableGet {
        /// Exact plugin-qualified descriptor key.
        key: String,
    },
    /// Requests setting get through the host/protocol boundary.
    SettingGet {
        /// Stable key for this value.
        key: String,
    },
    /// Requests setting set through the host/protocol boundary.
    SettingSet {
        /// Stable key for this value.
        key: String,
        /// Payload value.
        value: Value,
    },
    /// Read a plugin setting together with its optimistic-concurrency revision.
    /// Missing settings return `null`.
    SettingGetVersioned {
        /// Stable key for this value.
        key: String,
    },
    /// Persist a plugin setting only when the current revision matches
    /// `expected_revision`. Revision `0` means the setting must not exist yet.
    SettingSetIfRevision {
        /// Stable key for this value.
        key: String,
        /// Payload value.
        value: Value,
        /// Revision that must still be current for the operation to proceed.
        expected_revision: i64,
    },
    /// Read a plugin preference for the current authenticated user. The host
    /// derives the user identity from the invocation actor; plugins never pass
    /// an arbitrary user identifier through this call.
    UserSettingGet {
        /// Stable key for this value.
        key: String,
    },
    /// Persist a plugin preference for the current authenticated user.
    UserSettingSet {
        /// Stable key for this value.
        key: String,
        /// Payload value.
        value: Value,
    },
    /// Read a current-user plugin preference together with its optimistic-
    /// concurrency revision. Missing settings return `null`.
    UserSettingGetVersioned {
        /// Stable key for this value.
        key: String,
    },
    /// Persist a current-user plugin preference only when its revision matches
    /// `expected_revision`. Revision `0` means the setting must not exist yet.
    UserSettingSetIfRevision {
        /// Stable key for this value.
        key: String,
        /// Payload value.
        value: Value,
        /// Revision that must still be current for the operation to proceed.
        expected_revision: i64,
    },
    /// Requests secret get through the host/protocol boundary.
    SecretGet {
        /// Stable key for this value.
        key: String,
    },
    /// Requests secret set through the host/protocol boundary.
    SecretSet {
        /// Stable key for this value.
        key: String,
        /// Payload value.
        value: Value,
    },
    /// Requests secret delete through the host/protocol boundary.
    SecretDelete {
        /// Stable key for this value.
        key: String,
    },
    /// Requests job enqueue through the host/protocol boundary.
    JobEnqueue {
        /// Job associated with this `HostCallRequest`.
        job: String,
        /// Structured payload carried by this value.
        payload: Value,
    },
    /// Execute a trusted host workflow in the current invocation transaction.
    WorkflowExecute {
        /// Request payload for the operation.
        request: WorkflowExecuteRequest,
    },
    /// Persist a trusted host workflow for background execution. The returned
    /// execution ID is stable across retries and is supplied to the provider as
    /// its idempotency key.
    WorkflowEnqueue {
        /// Request payload for the operation.
        request: WorkflowEnqueueRequest,
    },
    /// Read a queued workflow execution owned by the calling plugin in the
    /// current execution scope.
    WorkflowExecutionGet {
        /// Request payload for the operation.
        request: WorkflowExecutionGetRequest,
    },
    /// Requests log through the host/protocol boundary.
    Log {
        /// Level associated with this `HostCallRequest`.
        level: String,
        /// Message associated with this `HostCallRequest`.
        message: String,
        /// Field definitions that make up this schema.
        fields: BTreeMap<String, Value>,
    },
    /// Requests execution scope through the host/protocol boundary.
    ExecutionScope,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for host call.
pub struct HostCallResponse {
    /// Ok associated with this `HostCallResponse`.
    pub ok: bool,
    /// Payload value.
    pub value: Option<Value>,
    /// Entity contracts declared by the plugin.
    pub entities: Option<Vec<StoredEntityWire>>,
    /// Entity key addressed by this value.
    pub entity: Option<StoredEntityWire>,
    /// Execution or ownership scope associated with this value.
    pub scope: Option<PluginExecutionScope>,
    /// Structured error information when the operation failed.
    pub error: Option<PluginInvocationError>,
}

impl HostCallResponse {
    /// Creates a successful response containing an arbitrary JSON value.
    pub fn value(value: Value) -> Self {
        Self {
            ok: true,
            value: Some(value),
            entities: None,
            entity: None,
            scope: None,
            error: None,
        }
    }

    /// Creates a successful response containing one optional entity record.
    pub fn entity(entity: Option<StoredEntityWire>) -> Self {
        Self {
            ok: true,
            value: None,
            entities: None,
            entity,
            scope: None,
            error: None,
        }
    }

    /// Creates a successful response containing an entity collection.
    pub fn entities(entities: Vec<StoredEntityWire>) -> Self {
        Self {
            ok: true,
            value: None,
            entities: Some(entities),
            entity: None,
            scope: None,
            error: None,
        }
    }

    /// Creates a successful response containing the current execution scope.
    pub fn scope(scope: PluginExecutionScope) -> Self {
        Self {
            ok: true,
            value: None,
            entities: None,
            entity: None,
            scope: Some(scope),
            error: None,
        }
    }

    /// Creates a successful response with no payload.
    pub fn unit() -> Self {
        Self::value(Value::Null)
    }

    /// Creates a failed response containing the supplied invocation error.
    pub fn failure(error: PluginInvocationError) -> Self {
        Self {
            ok: false,
            value: None,
            entities: None,
            entity: None,
            scope: None,
            error: Some(error),
        }
    }
}

#[cfg(test)]
#[path = "../tests/unit/host_call.rs"]
mod tests;
