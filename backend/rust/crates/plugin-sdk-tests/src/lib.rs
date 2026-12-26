//! Native test harness and assertions for Plugmatica backend plugin facets.
//!
//! The harness installs an in-memory implementation of the same host-call contract used by WASM
//! plugins so backend handlers can be tested without starting the runtime host.

#![deny(missing_docs)]

use plugmatica_protocol::{
    AccessPolicy, BlobChecksum, BlobMetadata, BlobOwner, BlobReaderHandle, BlobState,
    BlobTransferGrant, BlobWriterHandle, GuestInvocation, GuestInvocationRequest,
    GuestInvocationResponse, HostCallRequest, HostCallResponse, ManagedConnection,
    OutboundHttpRequest, OutboundHttpResponse, OutboundSftpRequest, OutboundSftpResponse,
    OutboundSmtpRequest, OutboundSmtpResponse, PluginActor, PluginBackendDescriptor,
    PluginExecutionScope, PluginInvocationContext, PluginInvocationError, StoredEntityWire,
    StoredSettingWire, WorkflowExecution, WorkflowExecutionStatus,
};
use plugmatica_sdk::{native_host, PluginRegistry};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Clone, Debug)]
struct TestRecord {
    pid: String,
    schema_version: u32,
    revision: i64,
    data: Value,
    secrets: BTreeMap<String, Value>,
}

#[derive(Clone, Debug)]
struct TestSetting {
    value: Value,
    revision: i64,
}

#[derive(Clone, Debug)]
struct TestBlob {
    metadata: BlobMetadata,
    expected_checksum: Option<BlobChecksum>,
    content: Vec<u8>,
}

#[derive(Clone, Debug)]
struct TestBlobWriter {
    blob: String,
    owner_plugin: String,
    owner_scope: PluginExecutionScope,
    expected_revision: i64,
    content: Vec<u8>,
}

#[derive(Clone, Debug)]
struct TestBlobReader {
    owner_plugin: String,
    owner_scope: PluginExecutionScope,
    content: Vec<u8>,
    offset: usize,
}

#[derive(Default)]
struct TestState {
    records: HashMap<(String, String, String), TestRecord>,
    entity_ids: HashMap<(String, String), String>,
    settings: HashMap<(String, String), TestSetting>,
    user_settings: HashMap<(String, String, String), TestSetting>,
    secrets: HashMap<(String, String), Value>,
    events: Vec<(String, String, Value)>,
    object_writes: Vec<(String, String, Value)>,
    jobs: Vec<(String, String, Value)>,
    logs: Vec<(String, String, String)>,
    cross_calls: HashMap<(String, String, String), Value>,
    blobs: HashMap<String, TestBlob>,
    blob_writers: HashMap<u32, TestBlobWriter>,
    blob_readers: HashMap<u32, TestBlobReader>,
    next_blob_stream_handle: u32,
    workflow_executions: HashMap<String, WorkflowExecution>,
    managed_connections: HashMap<String, ManagedConnection>,
    http_responses: HashMap<(String, String), OutboundHttpResponse>,
    http_requests: Vec<OutboundHttpRequest>,
    sftp_responses: HashMap<String, OutboundSftpResponse>,
    sftp_requests: Vec<OutboundSftpRequest>,
    smtp_responses: HashMap<String, OutboundSmtpResponse>,
    smtp_requests: Vec<OutboundSmtpRequest>,
}

thread_local! {
    static ACTIVE_CONTEXT: RefCell<Option<PluginInvocationContext>> = const { RefCell::new(None) };
}

/// Native SDK harness. It exercises the same guest-side host-call API used by
/// WASM plugins, but replaces the WASM imports with an in-memory host.
pub struct TestRuntime {
    state: Arc<Mutex<TestState>>,
    _guard: native_host::NativeHostGuard,
}

struct TestNativeHost {
    state: Arc<Mutex<TestState>>,
}

impl native_host::NativeHost for TestNativeHost {
    fn host_call(&self, request: HostCallRequest) -> HostCallResponse {
        dispatch_host_call(&self.state, request)
    }

    fn blob_writer_write(
        &self,
        handle: u32,
        bytes: &[u8],
    ) -> std::result::Result<usize, PluginInvocationError> {
        dispatch_blob_writer_write(&self.state, handle, bytes)
    }

    fn blob_reader_read(
        &self,
        handle: u32,
        buffer: &mut [u8],
    ) -> std::result::Result<usize, PluginInvocationError> {
        dispatch_blob_reader_read(&self.state, handle, buffer)
    }
}

impl Default for TestRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl TestRuntime {
    /// Creates a new value.
    pub fn new() -> Self {
        let state = Arc::new(Mutex::new(TestState::default()));
        let guard = native_host::install(TestNativeHost {
            state: Arc::clone(&state),
        });
        Self {
            state,
            _guard: guard,
        }
    }

    /// Registers cross result for the test runtime.
    pub fn register_cross_result(&self, kind: &str, plugin: &str, key: &str, value: Value) {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .cross_calls
            .insert(
                (kind.to_string(), plugin.to_string(), key.to_string()),
                value,
            );
    }

    /// Overrides a provider contribution result for one exact request payload.
    /// Other calls continue to use `register_cross_result("provider", ...)`.
    /// This permits native tests of multi-operation provider contracts without
    /// a second simulated provider stack or application-level fake.
    pub fn register_provider_result_for_payload(
        &self,
        plugin: &str,
        provider: &str,
        payload: &Value,
        result: Value,
    ) {
        let request_key = format!(
            "{provider}:{}",
            serde_json::to_string(payload).expect("provider test payload must serialize"),
        );
        self.register_cross_result("provider_payload", plugin, &request_key, result);
    }

    /// Overrides one cross-plugin query result for an exact request payload.
    /// Other requests retain the ordinary `register_cross_result` fallback.
    /// Useful for testing a domain consumer of a paginated owner query.
    pub fn register_query_result_for_payload(
        &self,
        plugin: &str,
        query: &str,
        payload: &Value,
        result: Value,
    ) {
        let key = format!(
            "{query}:{}",
            serde_json::to_string(payload).expect("query test payload must serialize"),
        );
        self.register_cross_result("query_payload", plugin, &key, result);
    }

    /// Registers object read result for the test runtime.
    pub fn register_object_read_result(&self, resource: &str, operation: &str, value: Value) {
        self.register_cross_result("object_read", resource, operation, value);
    }

    /// Registers object write result for the test runtime.
    pub fn register_object_write_result(&self, resource: &str, operation: &str, value: Value) {
        self.register_cross_result("object_write", resource, operation, value);
    }

    /// Registers workflow result for the test runtime.
    pub fn register_workflow_result(&self, workflow: &str, value: Value) {
        self.register_cross_result("workflow", "host", workflow, value);
    }

    /// Registers one managed Connection returned by the host for its opaque PID.
    pub fn register_managed_connection(&self, connection: ManagedConnection) {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .managed_connections
            .insert(connection.pid.clone(), connection);
    }

    /// Registers a deterministic response for one exact outbound method/URL.
    pub fn register_http_response(&self, method: &str, url: &str, response: OutboundHttpResponse) {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .http_responses
            .insert(
                (method.trim().to_ascii_uppercase(), url.to_string()),
                response,
            );
    }

    /// Http requests.
    pub fn http_requests(&self) -> Vec<OutboundHttpRequest> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .http_requests
            .clone()
    }

    /// Registers SFTP response for the test runtime.
    pub fn register_sftp_response(
        &self,
        request: OutboundSftpRequest,
        response: OutboundSftpResponse,
    ) {
        let key = serde_json::to_string(&request).expect("test SFTP request should serialize");
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .sftp_responses
            .insert(key, response);
    }

    /// Sftp requests.
    pub fn sftp_requests(&self) -> Vec<OutboundSftpRequest> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .sftp_requests
            .clone()
    }

    /// Registers one exact host SMTP response, with no simulated credential access.
    pub fn register_smtp_response(
        &self,
        request: OutboundSmtpRequest,
        response: OutboundSmtpResponse,
    ) {
        let key = serde_json::to_string(&request).expect("valid SMTP request");
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .smtp_responses
            .insert(key, response);
    }

    /// Records the guest-originated SMTP messages; the host owns server configuration.
    pub fn smtp_requests(&self) -> Vec<OutboundSmtpRequest> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .smtp_requests
            .clone()
    }

    /// Marks workflow success as complete in the test runtime.
    pub fn complete_workflow_success(&self, execution_id: &str, output: Value) {
        let mut state = self.state.lock().expect("test host mutex poisoned");
        let execution = state
            .workflow_executions
            .get_mut(execution_id)
            .expect("test workflow execution should exist");
        execution.status = WorkflowExecutionStatus::Succeeded;
        execution.attempts += 1;
        execution.output = Some(output);
        execution.error = None;
        execution.updated_at = "2026-08-25T00:00:01Z".to_string();
        execution.completed_at = Some("2026-08-25T00:00:01Z".to_string());
    }

    /// Marks blob content as complete in the test runtime.
    pub fn complete_blob_content(
        &self,
        blob: &plugmatica_protocol::BlobRef,
        uploaded_bytes: u64,
        checksum: Option<BlobChecksum>,
    ) -> BlobMetadata {
        let mut state = self.state.lock().expect("test host mutex poisoned");
        let stored = state
            .blobs
            .get_mut(blob.as_str())
            .expect("test blob should exist");
        stored.metadata.uploaded_bytes = uploaded_bytes;
        stored.metadata.content_complete = true;
        stored.metadata.checksum = checksum;
        stored.content = vec![0; usize::try_from(uploaded_bytes).expect("test blob size")];
        stored.metadata.revision += 1;
        stored.metadata.updated_at = "2026-08-25T00:00:00Z".to_string();
        stored.metadata.clone()
    }

    /// Invokes a registered backend handler through the native test host.
    ///
    /// The default actor is a test user. Host-enforced access policy is not
    /// simulated; installed-runtime authorization must be tested separately.
    pub fn invoke(
        &self,
        plugin_key: &str,
        plugin_version: &str,
        registry: &PluginRegistry,
        invocation: GuestInvocation,
    ) -> GuestInvocationResponse {
        self.invoke_as_actor(
            plugin_key,
            plugin_version,
            registry,
            invocation,
            PluginActor {
                pid: Some("test-user".to_string()),
                kind: Some("user".to_string()),
                display_name: Some("Test User".to_string()),
                scopes: vec!["test".to_string()],
            },
        )
    }

    /// Runs a handler with a caller-supplied actor. This tests guest-side actor
    /// checks, not the host's route/command/entity authorization policy.
    pub fn invoke_as_actor(
        &self,
        plugin_key: &str,
        plugin_version: &str,
        registry: &PluginRegistry,
        invocation: GuestInvocation,
        actor: PluginActor,
    ) -> GuestInvocationResponse {
        let context = PluginInvocationContext {
            plugin_key: plugin_key.to_string(),
            plugin_version: plugin_version.to_string(),
            actor,
            scope: PluginExecutionScope::runtime(),
            invocation_id: Uuid::new_v4().to_string(),
            correlation_id: Uuid::new_v4().to_string(),
            depth: 0,
        };

        for entity in registry.descriptor().entities {
            if let Some(id) = entity.fields.iter().find(|field| field.id) {
                self.state
                    .lock()
                    .expect("test host mutex poisoned")
                    .entity_ids
                    .insert((plugin_key.to_string(), entity.key), id.name.clone());
            }
        }
        ACTIVE_CONTEXT.with(|slot| {
            *slot.borrow_mut() = Some(context.clone());
        });
        let response = registry.handle(GuestInvocationRequest {
            context,
            invocation,
        });
        ACTIVE_CONTEXT.with(|slot| {
            *slot.borrow_mut() = None;
        });
        response
    }

    /// Returns the events published during the test run.
    pub fn events(&self) -> Vec<(String, String, Value)> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .events
            .clone()
    }

    /// Returns the exact object-write requests submitted by guest plugins as
    /// `(resource, operation, payload)`; the native harness does not simulate
    /// host authorization or transaction commit for these calls.
    pub fn object_writes(&self) -> Vec<(String, String, Value)> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .object_writes
            .clone()
    }

    /// Returns the background jobs enqueued during the test run.
    pub fn jobs(&self) -> Vec<(String, String, Value)> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .jobs
            .clone()
    }

    /// Captured guest log entries as `(plugin_key, level, message)`.
    pub fn logs(&self) -> Vec<(String, String, String)> {
        self.state
            .lock()
            .expect("test host mutex poisoned")
            .logs
            .clone()
    }

    /// Builds the backend descriptor for a registry under test.
    pub fn descriptor(registry: &PluginRegistry) -> PluginBackendDescriptor {
        registry.descriptor()
    }
}

/// Builds a native registry from the same registration function that the
/// `#[plugin]` macro exports to WASM. Never duplicate registration in tests.
pub fn registry_from(register: fn(&mut PluginRegistry)) -> PluginRegistry {
    let mut registry = PluginRegistry::new();
    register(&mut registry);
    registry
}

/// Builds a descriptor from production registration without a plugin-specific
/// `descriptor()` factory. The guest ABI owns production descriptor generation.
pub fn descriptor_from(register: fn(&mut PluginRegistry)) -> PluginBackendDescriptor {
    TestRuntime::descriptor(&registry_from(register))
}

/// Asserts the *effective* access policy for a standard entity operation,
/// including inheritance from the entity when no override is registered.
/// This asserts descriptor metadata only, never host ACL enforcement.
pub fn assert_entity_operation_policy(
    descriptor: &PluginBackendDescriptor,
    entity_key: &str,
    operation: &str,
    expected: &AccessPolicy,
) {
    assert!(
        plugmatica_protocol::EntityDescriptor::STANDARD_OPERATIONS.contains(&operation),
        "unsupported standard entity operation: {operation}"
    );
    let entity = descriptor
        .entities
        .iter()
        .find(|entity| entity.key == entity_key)
        .unwrap_or_else(|| panic!("missing entity {entity_key}"));
    assert_eq!(
        entity.operation_policy(operation),
        expected,
        "effective policy differs for entity {entity_key}.{operation}"
    );
}

/// Assert descriptor valid.
pub fn assert_descriptor_valid(registry: &PluginRegistry) {
    let descriptor = registry.descriptor();
    let errors = descriptor.current_contract_errors();
    assert!(errors.is_empty(), "plugin descriptor errors: {errors:#?}");
}

/// Assert descriptor json.
pub fn assert_descriptor_json(registry: &PluginRegistry, expected: &str) {
    let expected: Value = serde_json::from_str(expected).expect("expected descriptor JSON invalid");
    let actual = serde_json::to_value(registry.descriptor()).expect("descriptor should serialize");
    assert_eq!(actual, expected);
}

/// Serializes a test value into `serde_json::Value`.
pub fn json<T: Serialize>(value: T) -> Value {
    serde_json::to_value(value).expect("test value should serialize")
}

fn current_test_user_pid(context: &PluginInvocationContext) -> Option<String> {
    (context.actor.kind.as_deref() == Some("user"))
        .then(|| context.actor.pid.clone().unwrap_or_default())
        .filter(|pid| !pid.trim().is_empty())
}

fn user_settings_unavailable_response(context: &PluginInvocationContext) -> HostCallResponse {
    HostCallResponse::failure(PluginInvocationError {
        code: "user_settings_unavailable".to_string(),
        message: "user settings require an authenticated user actor".to_string(),
        status: Some(403),
        details: Some(json!({
            "actorKind": context.actor.kind.as_deref(),
        })),
    })
}

fn dispatch_host_call(state: &Arc<Mutex<TestState>>, request: HostCallRequest) -> HostCallResponse {
    let context = ACTIVE_CONTEXT.with(|slot| slot.borrow().clone());
    let Some(context) = context else {
        return HostCallResponse::failure(protocol_error(
            "test_context_missing",
            "No active TestRuntime invocation context",
        ));
    };

    let mut state = state.lock().expect("test host mutex poisoned");
    match request {
        HostCallRequest::ObjectRead {
            resource,
            operation,
            payload,
        } => {
            if resource == "relationships" && operation == "authorize" {
                let parsed = serde_json::from_value::<plugmatica_protocol::EntityRelationshipRequest>(
                    payload,
                );
                match parsed {
                    Ok(request) if request.validate().is_ok() => {
                        let key = (request.plugin, request.entity, request.pid);
                        value_response(json!({"visible": state.records.contains_key(&key)}))
                    }
                    _ => HostCallResponse::failure(protocol_error(
                        "invalid_relationship_request",
                        "Invalid test relationship request",
                    )),
                }
            } else {
                cross_result(&state, "object_read", &resource, &operation)
            }
        }
        HostCallRequest::ObjectWrite {
            resource,
            operation,
            payload,
        } => {
            state
                .object_writes
                .push((resource.clone(), operation.clone(), payload));
            cross_result(&state, "object_write", &resource, &operation)
        }
        HostCallRequest::ObjectWrite {
            resource,
            operation,
            payload: _,
        } => cross_result(&state, "object_write", &resource, &operation),
        HostCallRequest::BlobCreate { request } => {
            let blob = plugmatica_protocol::BlobRef::parse(Uuid::new_v4().to_string())
                .expect("generated test blob reference");
            let metadata = BlobMetadata {
                blob: blob.clone(),
                owner: BlobOwner {
                    plugin: context.plugin_key.clone(),
                    scope: context.scope.clone(),
                },
                state: BlobState::Pending,
                storage_class: request.storage_class,
                revision: 1,
                file_name: request.file_name,
                content_type: request.content_type,
                expected_size_bytes: request.expected_size_bytes,
                uploaded_bytes: 0,
                content_complete: false,
                checksum: None,
                created_at: "2026-08-25T00:00:00Z".to_string(),
                updated_at: "2026-08-25T00:00:00Z".to_string(),
                committed_at: None,
                deleted_at: None,
                expires_at: Some("2026-08-26T00:00:00Z".to_string()),
            };
            state.blobs.insert(
                blob.as_str().to_string(),
                TestBlob {
                    metadata: metadata.clone(),
                    expected_checksum: request.expected_checksum,
                    content: Vec::new(),
                },
            );
            blob_value(metadata)
        }
        HostCallRequest::BlobStat { request } => {
            let Some(blob) = state.blobs.get(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
            {
                return blob_not_found();
            }
            blob_value(blob.metadata.clone())
        }
        HostCallRequest::BlobCommit { request } => {
            let Some(blob) = state.blobs.get_mut(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
            {
                return blob_not_found();
            }
            if blob.metadata.revision != request.expected_revision {
                return blob_failure(
                    "blob_revision_conflict",
                    "Blob revision does not match",
                    409,
                );
            }
            if blob.metadata.state != BlobState::Pending {
                return blob_failure("blob_state_conflict", "Blob is not pending", 409);
            }
            if !blob.metadata.content_complete
                || blob
                    .metadata
                    .expected_size_bytes
                    .is_some_and(|expected| expected != blob.metadata.uploaded_bytes)
                || blob
                    .expected_checksum
                    .as_ref()
                    .is_some_and(|expected| blob.metadata.checksum.as_ref() != Some(expected))
            {
                return blob_failure("blob_content_incomplete", "Blob content is not ready", 409);
            }
            blob.metadata.state = BlobState::Committed;
            blob.metadata.revision += 1;
            blob.metadata.committed_at = Some("2026-08-25T00:00:01Z".to_string());
            blob.metadata.expires_at = None;
            blob.metadata.updated_at = "2026-08-25T00:00:01Z".to_string();
            blob_value(blob.metadata.clone())
        }
        HostCallRequest::BlobDelete { request } => {
            let Some(blob) = state.blobs.get_mut(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
            {
                return blob_not_found();
            }
            if blob.metadata.revision != request.expected_revision {
                return blob_failure(
                    "blob_revision_conflict",
                    "Blob revision does not match",
                    409,
                );
            }
            if blob.metadata.state == BlobState::Deleted {
                return blob_failure("blob_state_conflict", "Blob is already deleted", 409);
            }
            blob.metadata.state = BlobState::Deleted;
            blob.metadata.revision += 1;
            blob.metadata.deleted_at = Some("2026-08-25T00:00:02Z".to_string());
            blob.metadata.updated_at = "2026-08-25T00:00:02Z".to_string();
            blob.content.clear();
            blob_value(blob.metadata.clone())
        }
        HostCallRequest::BlobWriterOpen { request } => {
            let Some(blob) = state.blobs.get(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
            {
                return blob_not_found();
            }
            if blob.metadata.revision != request.expected_revision {
                return blob_failure(
                    "blob_revision_conflict",
                    "Blob revision does not match",
                    409,
                );
            }
            if blob.metadata.state != BlobState::Pending || blob.metadata.content_complete {
                return blob_failure("blob_state_conflict", "Blob is not writable", 409);
            }
            let blob_ref = request.blob.clone();
            let handle = allocate_blob_stream_handle(&mut state);
            state.blob_writers.insert(
                handle,
                TestBlobWriter {
                    blob: blob_ref.as_str().to_string(),
                    owner_plugin: context.plugin_key,
                    owner_scope: context.scope,
                    expected_revision: request.expected_revision,
                    content: Vec::new(),
                },
            );
            value_response(BlobWriterHandle {
                handle,
                blob: blob_ref,
                max_chunk_bytes: 8 * 1024 * 1024,
                max_blob_bytes: 20 * 1024 * 1024 * 1024,
            })
        }
        HostCallRequest::BlobWriterFinish { request } => {
            let Some(writer) = state.blob_writers.remove(&request.handle) else {
                return blob_failure(
                    "blob_stream_handle_not_found",
                    "Blob writer handle is not active",
                    404,
                );
            };
            if writer.owner_plugin != context.plugin_key || writer.owner_scope != context.scope {
                return blob_not_found();
            }
            let Some(blob) = state.blobs.get_mut(&writer.blob) else {
                return blob_not_found();
            };
            if blob.metadata.revision != writer.expected_revision {
                return blob_failure(
                    "blob_revision_conflict",
                    "Blob revision does not match",
                    409,
                );
            }
            if blob
                .metadata
                .expected_size_bytes
                .is_some_and(|expected| expected != writer.content.len() as u64)
            {
                return blob_failure(
                    "blob_content_incomplete",
                    "Blob writer size does not match expected size",
                    409,
                );
            }
            let checksum = BlobChecksum::sha256(format!("{:x}", Sha256::digest(&writer.content)))
                .expect("test writer checksum");
            if blob
                .expected_checksum
                .as_ref()
                .is_some_and(|expected| expected != &checksum)
            {
                return blob_failure(
                    "blob_checksum_mismatch",
                    "Blob writer checksum does not match",
                    409,
                );
            }
            blob.content = writer.content;
            blob.metadata.uploaded_bytes = blob.content.len() as u64;
            blob.metadata.content_complete = true;
            blob.metadata.checksum = Some(checksum);
            blob.metadata.revision += 1;
            blob.metadata.updated_at = "2026-08-25T00:00:01Z".to_string();
            blob_value(blob.metadata.clone())
        }
        HostCallRequest::BlobWriterDrop { request } => {
            state.blob_writers.remove(&request.handle);
            HostCallResponse::unit()
        }
        HostCallRequest::BlobReaderOpen { request } => {
            let Some(blob) = state.blobs.get(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
            {
                return blob_not_found();
            }
            if blob.metadata.state != BlobState::Committed || !blob.metadata.content_complete {
                return blob_failure("blob_state_conflict", "Blob is not committed", 409);
            }
            let blob_ref = request.blob.clone();
            let size_bytes = blob.content.len() as u64;
            let content = blob.content.clone();
            let handle = allocate_blob_stream_handle(&mut state);
            state.blob_readers.insert(
                handle,
                TestBlobReader {
                    owner_plugin: context.plugin_key,
                    owner_scope: context.scope,
                    content,
                    offset: 0,
                },
            );
            value_response(BlobReaderHandle {
                handle,
                blob: blob_ref,
                size_bytes,
                max_chunk_bytes: 8 * 1024 * 1024,
            })
        }
        HostCallRequest::BlobReaderDrop { request } => {
            state.blob_readers.remove(&request.handle);
            HostCallResponse::unit()
        }
        HostCallRequest::BlobTransferGrantCreate { request } => {
            let Some(blob) = state.blobs.get(request.blob.as_str()) else {
                return blob_not_found();
            };
            if blob.metadata.owner.plugin != context.plugin_key
                || blob.metadata.owner.scope != context.scope
                || blob.metadata.revision != request.expected_revision
            {
                return blob_not_found();
            }
            let token = format!("test{}", Uuid::new_v4().simple());
            value_response(BlobTransferGrant {
                url_path: format!("/api/runtime/blobs/transfers/{token}"),
                token,
                blob: request.blob,
                operation: request.operation,
                expires_at: "2026-08-25T00:05:00Z".to_string(),
            })
        }
        HostCallRequest::ConnectionGet { connection } => state
            .managed_connections
            .get(&connection.id)
            .cloned()
            .map(value_response)
            .unwrap_or_else(|| {
                HostCallResponse::failure(PluginInvocationError {
                    code: "test_connection_missing".to_string(),
                    message: format!("No test Connection configured for {}", connection.id),
                    status: Some(404),
                    details: Some(json!({ "source": "plugin-sdk-tests" })),
                })
            }),
        HostCallRequest::ConnectionTryGet { connection } => state
            .managed_connections
            .get(&connection.id)
            .cloned()
            .map(value_response)
            .unwrap_or_else(|| value_response(Value::Null)),
        HostCallRequest::OutboundHttp { request } => {
            let key = (
                request.method.trim().to_ascii_uppercase(),
                request.url.clone(),
            );
            state.http_requests.push(request);
            state
                .http_responses
                .get(&key)
                .cloned()
                .map(value_response)
                .unwrap_or_else(|| {
                    HostCallResponse::failure(PluginInvocationError {
                        code: "test_http_response_missing".to_string(),
                        message: format!(
                            "No test HTTP response configured for {} {}",
                            key.0, key.1
                        ),
                        status: Some(502),
                        details: Some(json!({ "source": "plugin-sdk-tests" })),
                    })
                })
        }
        HostCallRequest::OutboundSftp { request } => {
            let key = serde_json::to_string(&request).expect("test SFTP request should serialize");
            state.sftp_requests.push(request);
            state
                .sftp_responses
                .get(&key)
                .cloned()
                .map(value_response)
                .unwrap_or_else(|| {
                    HostCallResponse::failure(PluginInvocationError {
                        code: "test_sftp_response_missing".to_string(),
                        message: "No test SFTP response configured for request".to_string(),
                        status: Some(502),
                        details: Some(json!({ "source": "plugin-sdk-tests" })),
                    })
                })
        }
        HostCallRequest::OutboundSmtp { request } => {
            let key = serde_json::to_string(&request).expect("valid SMTP request");
            state.smtp_requests.push(request);
            state
                .smtp_responses
                .get(&key)
                .cloned()
                .map(value_response)
                .unwrap_or_else(|| {
                    HostCallResponse::failure(PluginInvocationError {
                        code: "test_smtp_response_missing".to_string(),
                        message: "No test SMTP response configured for request".to_string(),
                        status: Some(502),
                        details: None,
                    })
                })
        }
        HostCallRequest::EntityCreate {
            requested_pid,
            plugin,
            entity,
            schema_version,
            data,
            secrets,
        } => {
            if requested_pid.is_some() && plugin != context.plugin_key {
                return HostCallResponse::failure(PluginInvocationError {
                    code: "entity_identity_owner_required".into(),
                    message: "Owner required".into(),
                    status: Some(403),
                    details: None,
                });
            }
            let pid = requested_pid.unwrap_or_else(|| Uuid::new_v4().to_string());
            test_create_record(
                &mut state,
                &context.plugin_key,
                plugin,
                entity,
                pid,
                schema_version,
                data,
                secrets,
            )
        }
        HostCallRequest::EntityGet {
            plugin,
            entity,
            pid,
        } => HostCallResponse::entity(
            state
                .records
                .get(&(plugin.clone(), entity, pid))
                .cloned()
                .map(|record| to_wire(record, plugin == context.plugin_key)),
        ),
        HostCallRequest::EntityUpdate {
            plugin,
            entity,
            pid,
            expected_revision,
            schema_version,
            data,
            secrets,
        } => {
            let key = (plugin.clone(), entity, pid);
            let Some(record) = state.records.get_mut(&key) else {
                return HostCallResponse::failure(protocol_error(
                    "entity_not_found",
                    "Entity was not found",
                ));
            };
            if record.revision != expected_revision {
                return HostCallResponse::failure(protocol_error(
                    "entity_revision_conflict",
                    "Entity revision does not match",
                ));
            }
            record.schema_version = schema_version.max(record.schema_version);
            record.revision += 1;
            record.data = data;
            if plugin == context.plugin_key {
                record.secrets = secrets;
            }
            HostCallResponse::entity(Some(to_wire(record.clone(), plugin == context.plugin_key)))
        }
        HostCallRequest::EntityDelete {
            plugin,
            entity,
            pid,
            expected_revision,
        } => {
            let key = (plugin, entity, pid);
            let Some(record) = state.records.get(&key) else {
                return HostCallResponse::failure(protocol_error(
                    "entity_not_found",
                    "Entity was not found",
                ));
            };
            if record.revision != expected_revision {
                return HostCallResponse::failure(protocol_error(
                    "entity_revision_conflict",
                    "Entity revision does not match",
                ));
            }
            state.records.remove(&key);
            HostCallResponse::unit()
        }
        HostCallRequest::EntityList {
            plugin,
            entity,
            query,
        } => {
            if query.has_query_options() && plugin != context.plugin_key {
                return HostCallResponse::failure(PluginInvocationError {
                    code: "entity_query_owner_required".into(),
                    message: "Owner-only extended query".into(),
                    status: Some(403),
                    details: None,
                });
            }
            if (query.after_pid.is_some() && (query.offset.is_some() || !query.sort.is_empty()))
                || (!query.sort.is_empty() && query.offset.is_none())
            {
                return HostCallResponse::failure(PluginInvocationError {
                    code: "invalid_entity_query".into(),
                    message: "Incompatible paging modes".into(),
                    status: Some(400),
                    details: None,
                });
            }
            let compare = |left: &Value, right: &Value| -> std::cmp::Ordering {
                match (left.as_f64(), right.as_f64()) {
                    (Some(a), Some(b)) => a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal),
                    _ => left.as_str().cmp(&right.as_str()),
                }
            };
            let mut records = state
                .records
                .iter()
                .filter(|((p, e, _), _)| p == &plugin && e == &entity)
                .map(|(_, row)| row.clone())
                .filter(|row| {
                    query.filters.iter().all(|f| {
                        use plugmatica_protocol::EntityFilterOperator as Operator;

                        let row_value = row.data.get(&f.field).unwrap_or(&Value::Null);
                        match f.operator {
                            Operator::Eq => match f.value.as_array() {
                                Some(values) => values.iter().any(|value| row_value == value),
                                None => row_value == &f.value,
                            },
                            Operator::In => f.value.as_array().is_some_and(|values| {
                                values.iter().any(|value| row_value == value)
                            }),
                            Operator::Contains | Operator::StartsWith | Operator::EndsWith => {
                                let Some(row_text) = row_value.as_str() else {
                                    return false;
                                };
                                let Some(filter_text) = f.value.as_str() else {
                                    return false;
                                };
                                let row_text = row_text.to_lowercase();
                                let filter_text = filter_text.to_lowercase();
                                match f.operator {
                                    Operator::Contains => row_text.contains(&filter_text),
                                    Operator::StartsWith => row_text.starts_with(&filter_text),
                                    Operator::EndsWith => row_text.ends_with(&filter_text),
                                    _ => unreachable!(),
                                }
                            }
                            Operator::Gt => {
                                compare(row_value, &f.value) == std::cmp::Ordering::Greater
                            }
                            Operator::Lt => {
                                compare(row_value, &f.value) == std::cmp::Ordering::Less
                            }
                        }
                    })
                })
                .filter(|row| {
                    query.ranges.iter().all(|r| {
                        let value = row.data.get(&r.field).unwrap_or(&Value::Null);
                        r.gte
                            .as_ref()
                            .map_or(true, |min| compare(value, min) != std::cmp::Ordering::Less)
                            && r.lt
                                .as_ref()
                                .map_or(true, |max| compare(value, max) == std::cmp::Ordering::Less)
                    })
                })
                .filter(|row| {
                    query.search.as_ref().map_or(true, |search| {
                        search.fields.iter().any(|field| {
                            row.data
                                .get(field)
                                .and_then(Value::as_str)
                                .map_or(false, |value| {
                                    value.to_lowercase().contains(&search.text.to_lowercase())
                                })
                        })
                    })
                })
                .collect::<Vec<_>>();
            records.sort_by(|a, b| {
                for sort in &query.sort {
                    let order = compare(
                        a.data.get(&sort.field).unwrap_or(&Value::Null),
                        b.data.get(&sort.field).unwrap_or(&Value::Null),
                    );
                    if order != std::cmp::Ordering::Equal {
                        return if sort.descending {
                            order.reverse()
                        } else {
                            order
                        };
                    }
                }
                a.pid.cmp(&b.pid)
            });
            let total = records.len();
            let mut grouped = BTreeMap::<Option<String>, u64>::new();
            if let Some(field) = &query.group_by {
                for row in &records {
                    *grouped
                        .entry(
                            row.data
                                .get(field)
                                .and_then(Value::as_str)
                                .map(str::to_string),
                        )
                        .or_default() += 1;
                }
            }
            let groups = grouped
                .into_iter()
                .map(|(value, count)| json!({"value":value,"count":count}))
                .collect::<Vec<_>>();
            let mut remaining = records
                .into_iter()
                .filter(|row| {
                    query
                        .after_pid
                        .as_deref()
                        .map_or(true, |pid| row.pid.as_str() > pid)
                })
                .skip(query.offset.unwrap_or(0) as usize)
                .collect::<Vec<_>>();
            let limit = query.limit.clamp(1, 500) as usize;
            let next_after_pid =
                if !query.count_only && query.offset.is_none() && remaining.len() > limit {
                    remaining.get(limit - 1).map(|row| row.pid.clone())
                } else {
                    None
                };
            remaining.truncate(limit);
            let items = if query.count_only {
                Vec::new()
            } else {
                remaining
                    .into_iter()
                    .map(|row| to_wire(row, plugin == context.plugin_key))
                    .collect()
            };
            let total = (query.include_total || query.count_only || query.group_by.is_some())
                .then_some(total as u64);
            let mut response = HostCallResponse::entities(items);
            response.value =
                Some(json!({"total":total,"groups":groups,"nextAfterPid":next_after_pid}));
            response
        }
        HostCallRequest::EventPublish { event, payload } => {
            state
                .events
                .push((context.plugin_key.clone(), event, payload));
            HostCallResponse::unit()
        }
        HostCallRequest::PlatformEventPublish { event, payload } => {
            state.events.push(("platform".to_string(), event, payload));
            HostCallResponse::unit()
        }
        HostCallRequest::PluginCommand {
            plugin,
            command,
            payload: _,
        } => cross_result(&state, "command", &plugin, &command),
        HostCallRequest::PluginQuery {
            plugin,
            query,
            payload,
        } => {
            let key = format!(
                "{query}:{}",
                serde_json::to_string(&payload).expect("query request must serialize"),
            );
            if state.cross_calls.contains_key(&(
                "query_payload".to_string(),
                plugin.clone(),
                key.clone(),
            )) {
                cross_result(&state, "query_payload", &plugin, &key)
            } else {
                cross_result(&state, "query", &plugin, &query)
            }
        }
        HostCallRequest::PluginCustom {
            plugin,
            surface,
            operation,
            payload: _,
        } => cross_result(&state, "custom", &plugin, &format!("{surface}:{operation}")),
        HostCallRequest::ProviderResolve {
            plugin,
            provider,
            payload,
        } => {
            let key = format!(
                "{provider}:{}",
                serde_json::to_string(&payload).expect("provider request must serialize"),
            );
            if state.cross_calls.contains_key(&(
                "provider_payload".to_string(),
                plugin.clone(),
                key.clone(),
            )) {
                cross_result(&state, "provider_payload", &plugin, &key)
            } else {
                cross_result(&state, "provider", &plugin, &provider)
            }
        }
        HostCallRequest::ConfigurationVariableGet { key } => HostCallResponse::value(
            state
                .settings
                .get(&(context.plugin_key.clone(), key))
                .map(|setting| setting.value.clone())
                .unwrap_or(Value::Null),
        ),
        HostCallRequest::SettingGet { key } => HostCallResponse::value(
            state
                .settings
                .get(&(context.plugin_key.clone(), key))
                .map(|setting| setting.value.clone())
                .unwrap_or(Value::Null),
        ),
        HostCallRequest::SettingSet { key, value } => {
            let setting_key = (context.plugin_key.clone(), key);
            let setting = state.settings.entry(setting_key).or_insert(TestSetting {
                value: Value::Null,
                revision: 0,
            });
            setting.value = value;
            setting.revision += 1;
            HostCallResponse::unit()
        }
        HostCallRequest::SettingGetVersioned { key } => {
            let value = state
                .settings
                .get(&(context.plugin_key.clone(), key))
                .map(|setting| {
                    serde_json::to_value(StoredSettingWire {
                        revision: setting.revision,
                        value: setting.value.clone(),
                    })
                    .expect("stored setting should encode")
                })
                .unwrap_or(Value::Null);
            HostCallResponse::value(value)
        }
        HostCallRequest::SettingSetIfRevision {
            key,
            value,
            expected_revision,
        } => {
            let setting_key = (context.plugin_key.clone(), key.clone());
            let actual_revision = state
                .settings
                .get(&setting_key)
                .map(|setting| setting.revision);
            let matches = match actual_revision {
                Some(actual_revision) => actual_revision == expected_revision,
                None => expected_revision == 0,
            };
            if !matches {
                return HostCallResponse::failure(PluginInvocationError {
                    code: "setting_revision_conflict".to_string(),
                    message: "Setting revision does not match".to_string(),
                    status: Some(409),
                    details: Some(json!({
                        "key": key,
                        "expectedRevision": expected_revision,
                        "actualRevision": actual_revision,
                    })),
                });
            }

            let revision = expected_revision + 1;
            state.settings.insert(
                setting_key,
                TestSetting {
                    value: value.clone(),
                    revision,
                },
            );
            HostCallResponse::value(
                serde_json::to_value(StoredSettingWire { revision, value })
                    .expect("stored setting should encode"),
            )
        }
        HostCallRequest::UserSettingGet { key } => {
            let Some(user_pid) = current_test_user_pid(&context) else {
                return user_settings_unavailable_response(&context);
            };
            HostCallResponse::value(
                state
                    .user_settings
                    .get(&(context.plugin_key.clone(), user_pid, key))
                    .map(|setting| setting.value.clone())
                    .unwrap_or(Value::Null),
            )
        }
        HostCallRequest::UserSettingSet { key, value } => {
            let Some(user_pid) = current_test_user_pid(&context) else {
                return user_settings_unavailable_response(&context);
            };
            let setting_key = (context.plugin_key.clone(), user_pid, key);
            let setting = state
                .user_settings
                .entry(setting_key)
                .or_insert(TestSetting {
                    value: Value::Null,
                    revision: 0,
                });
            setting.value = value;
            setting.revision += 1;
            HostCallResponse::unit()
        }
        HostCallRequest::UserSettingGetVersioned { key } => {
            let Some(user_pid) = current_test_user_pid(&context) else {
                return user_settings_unavailable_response(&context);
            };
            let value = state
                .user_settings
                .get(&(context.plugin_key.clone(), user_pid, key))
                .map(|setting| {
                    serde_json::to_value(StoredSettingWire {
                        revision: setting.revision,
                        value: setting.value.clone(),
                    })
                    .expect("stored user setting should encode")
                })
                .unwrap_or(Value::Null);
            HostCallResponse::value(value)
        }
        HostCallRequest::UserSettingSetIfRevision {
            key,
            value,
            expected_revision,
        } => {
            let Some(user_pid) = current_test_user_pid(&context) else {
                return user_settings_unavailable_response(&context);
            };
            let setting_key = (context.plugin_key.clone(), user_pid, key.clone());
            let actual_revision = state
                .user_settings
                .get(&setting_key)
                .map(|setting| setting.revision);
            let matches = match actual_revision {
                Some(actual_revision) => actual_revision == expected_revision,
                None => expected_revision == 0,
            };
            if !matches {
                return HostCallResponse::failure(PluginInvocationError {
                    code: "setting_revision_conflict".to_string(),
                    message: "Setting revision does not match".to_string(),
                    status: Some(409),
                    details: Some(json!({
                        "key": key,
                        "expectedRevision": expected_revision,
                        "actualRevision": actual_revision,
                    })),
                });
            }

            let revision = expected_revision + 1;
            state.user_settings.insert(
                setting_key,
                TestSetting {
                    value: value.clone(),
                    revision,
                },
            );
            HostCallResponse::value(
                serde_json::to_value(StoredSettingWire { revision, value })
                    .expect("stored user setting should encode"),
            )
        }
        HostCallRequest::SecretGet { key } => HostCallResponse::value(
            state
                .secrets
                .get(&(context.plugin_key.clone(), key))
                .cloned()
                .unwrap_or(Value::Null),
        ),
        HostCallRequest::SecretSet { key, value } => {
            state
                .secrets
                .insert((context.plugin_key.clone(), key), value);
            HostCallResponse::unit()
        }
        HostCallRequest::SecretDelete { key } => {
            state.secrets.remove(&(context.plugin_key.clone(), key));
            HostCallResponse::unit()
        }
        HostCallRequest::JobEnqueue { job, payload } => {
            state.jobs.push((context.plugin_key.clone(), job, payload));
            HostCallResponse::unit()
        }
        HostCallRequest::WorkflowExecute { request } => {
            cross_result(&state, "workflow", "host", &request.workflow)
        }
        HostCallRequest::WorkflowEnqueue { request } => {
            let execution_id = Uuid::new_v4().to_string();
            let execution = WorkflowExecution {
                execution_id: execution_id.clone(),
                workflow: request.workflow,
                status: WorkflowExecutionStatus::Pending,
                attempts: 0,
                output: None,
                error: None,
                correlation_id: context.correlation_id,
                created_at: "2026-08-25T00:00:00Z".to_string(),
                updated_at: "2026-08-25T00:00:00Z".to_string(),
                completed_at: None,
            };
            state
                .workflow_executions
                .insert(execution_id, execution.clone());
            value_response(execution)
        }
        HostCallRequest::WorkflowExecutionGet { request } => state
            .workflow_executions
            .get(&request.execution_id)
            .cloned()
            .map(value_response)
            .unwrap_or_else(|| {
                HostCallResponse::failure(protocol_error(
                    "workflow_execution_not_found",
                    "Workflow execution was not found",
                ))
            }),
        HostCallRequest::Log {
            level,
            message,
            fields: _,
        } => {
            state.logs.push((context.plugin_key, level, message));
            HostCallResponse::unit()
        }
        HostCallRequest::ExecutionScope => HostCallResponse::scope(context.scope),
    }
}

fn dispatch_blob_writer_write(
    state: &Arc<Mutex<TestState>>,
    handle: u32,
    bytes: &[u8],
) -> std::result::Result<usize, PluginInvocationError> {
    let context = ACTIVE_CONTEXT
        .with(|slot| slot.borrow().clone())
        .ok_or_else(|| {
            blob_protocol_error(
                "test_context_missing",
                "No active TestRuntime invocation context",
                500,
            )
        })?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err(blob_protocol_error(
            "blob_stream_chunk_too_large",
            "Blob writer chunk exceeds test host limit",
            413,
        ));
    }
    let mut state = state.lock().expect("test host mutex poisoned");
    let writer = state.blob_writers.get(&handle).ok_or_else(|| {
        blob_protocol_error(
            "blob_stream_handle_not_found",
            "Blob writer handle is not active",
            404,
        )
    })?;
    if writer.owner_plugin != context.plugin_key || writer.owner_scope != context.scope {
        return Err(blob_protocol_error(
            "blob_stream_handle_not_found",
            "Blob writer handle is not active",
            404,
        ));
    }
    let expected_size = state
        .blobs
        .get(&writer.blob)
        .and_then(|blob| blob.metadata.expected_size_bytes);
    let writer = state
        .blob_writers
        .get_mut(&handle)
        .expect("test blob writer disappeared while locked");
    let next_size = writer
        .content
        .len()
        .checked_add(bytes.len())
        .ok_or_else(|| {
            blob_protocol_error(
                "blob_stream_size_overflow",
                "Blob writer size overflow",
                413,
            )
        })?;
    if expected_size.is_some_and(|expected| next_size as u64 > expected) {
        return Err(blob_protocol_error(
            "blob_stream_size_exceeded",
            "Blob writer exceeded expected size",
            413,
        ));
    }
    writer.content.extend_from_slice(bytes);
    Ok(bytes.len())
}

fn dispatch_blob_reader_read(
    state: &Arc<Mutex<TestState>>,
    handle: u32,
    buffer: &mut [u8],
) -> std::result::Result<usize, PluginInvocationError> {
    let context = ACTIVE_CONTEXT
        .with(|slot| slot.borrow().clone())
        .ok_or_else(|| {
            blob_protocol_error(
                "test_context_missing",
                "No active TestRuntime invocation context",
                500,
            )
        })?;
    if buffer.len() > 8 * 1024 * 1024 {
        return Err(blob_protocol_error(
            "blob_stream_chunk_too_large",
            "Blob reader buffer exceeds test host limit",
            413,
        ));
    }
    let mut state = state.lock().expect("test host mutex poisoned");
    let reader = state.blob_readers.get_mut(&handle).ok_or_else(|| {
        blob_protocol_error(
            "blob_stream_handle_not_found",
            "Blob reader handle is not active",
            404,
        )
    })?;
    if reader.owner_plugin != context.plugin_key || reader.owner_scope != context.scope {
        return Err(blob_protocol_error(
            "blob_stream_handle_not_found",
            "Blob reader handle is not active",
            404,
        ));
    }
    let remaining = &reader.content[reader.offset..];
    let read = remaining.len().min(buffer.len());
    buffer[..read].copy_from_slice(&remaining[..read]);
    reader.offset += read;
    Ok(read)
}

fn allocate_blob_stream_handle(state: &mut TestState) -> u32 {
    let handle = state.next_blob_stream_handle.max(1);
    state.next_blob_stream_handle = handle.checked_add(1).unwrap_or(1);
    handle
}

fn to_wire(record: TestRecord, owner: bool) -> StoredEntityWire {
    StoredEntityWire {
        pid: record.pid,
        schema_version: record.schema_version,
        revision: record.revision,
        data: record.data,
        secrets: if owner {
            record.secrets
        } else {
            BTreeMap::new()
        },
    }
}

fn cross_result(state: &TestState, kind: &str, plugin: &str, key: &str) -> HostCallResponse {
    match state
        .cross_calls
        .get(&(kind.to_string(), plugin.to_string(), key.to_string()))
        .cloned()
    {
        Some(value) => HostCallResponse::value(value),
        None => HostCallResponse::failure(protocol_error(
            "test_cross_call_missing",
            &format!("No test result configured for {kind} {plugin}:{key}"),
        )),
    }
}

fn protocol_error(code: &str, message: &str) -> PluginInvocationError {
    PluginInvocationError {
        code: code.to_string(),
        message: message.to_string(),
        status: Some(500),
        details: Some(json!({ "source": "plugin-sdk-tests" })),
    }
}

fn blob_value(metadata: BlobMetadata) -> HostCallResponse {
    HostCallResponse::value(
        serde_json::to_value(metadata).expect("test blob metadata should serialize"),
    )
}

fn value_response(value: impl Serialize) -> HostCallResponse {
    HostCallResponse::value(serde_json::to_value(value).expect("test host value should serialize"))
}

fn blob_not_found() -> HostCallResponse {
    blob_failure(
        "blob_not_found",
        "Blob was not found in the current plugin execution scope",
        404,
    )
}

fn blob_failure(code: &str, message: &str, status: u16) -> HostCallResponse {
    HostCallResponse::failure(blob_protocol_error(code, message, status))
}

fn blob_protocol_error(code: &str, message: &str, status: u16) -> PluginInvocationError {
    PluginInvocationError {
        code: code.to_string(),
        message: message.to_string(),
        status: Some(status),
        details: Some(json!({ "source": "plugin-sdk-tests" })),
    }
}

#[cfg(test)]
#[path = "../tests/unit/lib.rs"]
mod tests;

fn test_create_record(
    state: &mut TestState,
    source: &str,
    plugin: String,
    entity: String,
    pid: String,
    schema_version: u32,
    mut data: Value,
    secrets: BTreeMap<String, Value>,
) -> HostCallResponse {
    if Uuid::parse_str(&pid).is_err() {
        return HostCallResponse::failure(protocol_error("invalid_pid", "Invalid entity PID"));
    }
    let id_field = state
        .entity_ids
        .get(&(plugin.clone(), entity.clone()))
        .cloned()
        .unwrap_or_else(|| "id".into());
    let key = (plugin.clone(), entity, pid.clone());
    if state.records.contains_key(&key) {
        return HostCallResponse::failure(PluginInvocationError {
            code: "entity_exists".into(),
            message: "Entity already exists".into(),
            status: Some(409),
            details: None,
        });
    }
    data[&id_field] = json!(pid);
    let record = TestRecord {
        pid,
        schema_version,
        revision: 1,
        data,
        secrets,
    };
    state.records.insert(key, record.clone());
    HostCallResponse::entity(Some(to_wire(record, plugin == source)))
}
