use serde::{Deserialize, Serialize};

/// Maximum bytes accepted for an opaque managed-resource identifier embedded in a workflow graph.
pub const MAX_WORKFLOW_RESOURCE_ID_BYTES: usize = 128;
/// Maximum bytes accepted for a managed-resource type key advertised by a source-less descriptor.
pub const MAX_WORKFLOW_RESOURCE_TYPE_BYTES: usize = 128;
/// Maximum bytes accepted for a dot-delimited configuration path containing a managed-resource reference.
pub const MAX_WORKFLOW_RESOURCE_CONFIG_PATH_BYTES: usize = 160;

/// Platform-managed resource kinds that a workflow may reference.
///
/// The enum is intentionally product-level rather than transport-specific. For
/// example, HTTP and SFTP are connection *types* under the shared `connection`
/// resource kind, not separate graph reference kinds.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowManagedResourceKind {
    /// Shared platform connection profile with credentials resolved only by the trusted host boundary.
    Connection,
    /// Persistent non-secret workflow configuration value.
    ConfigVariable,
    /// Durable event contract owned by a plugin or workflow management.
    EventContract,
    /// Another workflow definition/version dependency.
    Workflow,
    /// Materialized trigger registration.
    Trigger,
    /// Durable schedule trigger resource.
    Schedule,
    /// Stable public webhook endpoint resource.
    Webhook,
    /// Reusable workflow template/blueprint.
    Template,
}

/// Materialized dependency categories recorded for an immutable workflow version.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowDependencyKind {
    /// Executable node contract contributed by core or a plugin.
    NodeContract,
    /// Installed plugin/package required by one or more workflow nodes.
    Plugin,
    /// Event contract consumed or emitted by the workflow.
    EventContract,
    /// Generic platform managed-resource reference declared by a node descriptor.
    ManagedResource,
    /// Pinned child workflow version used by a Run Workflow node.
    ChildWorkflow,
}

/// Current compatibility/availability state of any host-managed resource.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ManagedResourceHealth {
    /// Resource currently resolves and satisfies the requested compatibility contract.
    Ready,
    /// Referenced resource no longer exists in the current scope/runtime.
    Missing,
    /// Resource exists but does not satisfy the requested compatibility contract.
    Incompatible,
    /// Resource exists but is administratively disabled.
    Disabled,
    /// Resource exists but its latest health check is failing.
    Unhealthy,
    /// The current runtime has no authoritative health signal for this resource.
    Unknown,
}

/// Current compatibility/availability state of a materialized Workflow dependency.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowDependencyHealth {
    /// Dependency currently resolves and satisfies the pinned compatibility contract.
    Ready,
    /// Referenced dependency no longer exists in the current scope/runtime.
    Missing,
    /// Dependency exists but no longer satisfies the pinned contract/type requirements.
    Incompatible,
    /// Dependency exists but is administratively disabled.
    Disabled,
    /// Dependency exists but its latest health check is failing.
    Unhealthy,
    /// The current runtime has no resolver for this dependency kind yet.
    Unknown,
}

/// Stable, scope-neutral reference stored in workflow authoring configuration.
///
/// The reference deliberately omits secret material and scope metadata. Scope
/// is derived from the workflow and checked by the host when resolving the
/// resource. `id` is an opaque platform identity (normally a public UUID/PID)
/// and must not be interpreted by source-less plugins or browser code.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowManagedResourceRef {
    /// Kind of resource being referenced.
    pub kind: WorkflowManagedResourceKind,
    /// Stable opaque public identity of the resource.
    pub id: String,
}

impl WorkflowManagedResourceRef {
    /// Validate the portable graph-level shape of this reference.
    ///
    /// Existence, scope, authorization, type compatibility and health are host
    /// concerns and are intentionally not decided by this structural helper.
    pub fn validate(&self) -> Result<(), String> {
        let id = self.id.trim();
        if id.is_empty() || id != self.id {
            return Err("managed resource id must be a trimmed non-empty value".into());
        }
        if id.len() > MAX_WORKFLOW_RESOURCE_ID_BYTES {
            return Err(format!(
                "managed resource id cannot exceed {MAX_WORKFLOW_RESOURCE_ID_BYTES} bytes"
            ));
        }
        if id.chars().any(char::is_control) {
            return Err("managed resource id cannot contain control characters".into());
        }
        Ok(())
    }
}

/// Declarative resource picker/validation hint contributed with a workflow node descriptor.
///
/// A source-less plugin uses this contract to say that a configuration field
/// contains a managed resource reference. The workflow editor can therefore
/// render a generic picker while the compiler/runtime can project the same
/// dependency without learning plugin-specific configuration semantics.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowResourceBindingDescriptor {
    /// Dot-delimited path inside the node `config` object that stores a [`WorkflowManagedResourceRef`].
    pub config_path: String,
    /// Required managed-resource kind.
    pub kind: WorkflowManagedResourceKind,
    /// Whether the field must contain a resource reference before publish/test compilation.
    #[serde(default)]
    pub required: bool,
    /// Optional compatible resource type keys. Empty means no exact-type restriction.
    #[serde(default)]
    pub compatible_types: Vec<String>,
    /// Optional provider-neutral managed-resource capabilities.
    ///
    /// When present, a resource is compatible when its type descriptor declares every listed
    /// capability. This lets workflow actions accept independently packaged provider types
    /// without naming those provider plugins.
    #[serde(default)]
    pub compatible_capabilities: Vec<String>,
    /// Additional permission scopes required when the referenced resource is used at runtime.
    #[serde(default)]
    pub required_scopes: Vec<String>,
    /// Optional platform-owned default binding key used when `config_path` has no explicit reference.
    ///
    /// The workflow stores only this semantic key in its immutable plan. The host resolves the key
    /// once when a durable run is admitted and pins the concrete resource identity into run context.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_binding_key: Option<String>,
}

impl WorkflowResourceBindingDescriptor {
    /// Validate descriptor-owned structural invariants.
    pub fn validate(&self) -> Vec<String> {
        let mut errors = Vec::new();
        let path = self.config_path.trim();
        if path.is_empty()
            || path != self.config_path
            || path.len() > MAX_WORKFLOW_RESOURCE_CONFIG_PATH_BYTES
            || path.split('.').any(|segment| segment.is_empty())
            || path.chars().any(char::is_control)
        {
            errors.push(format!(
                "configPath must be a trimmed non-empty dot path up to {MAX_WORKFLOW_RESOURCE_CONFIG_PATH_BYTES} bytes"
            ));
        }
        let mut seen_types = std::collections::BTreeSet::new();
        for resource_type in &self.compatible_types {
            let normalized = resource_type.trim().to_ascii_lowercase();
            if normalized.is_empty()
                || normalized != *resource_type
                || normalized.len() > MAX_WORKFLOW_RESOURCE_TYPE_BYTES
                || !normalized.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | ':')
                })
            {
                errors.push(format!(
                    "compatible resource type '{resource_type}' must be lowercase, trimmed, use only letters/digits/dot/dash/underscore/colon and fit within {MAX_WORKFLOW_RESOURCE_TYPE_BYTES} bytes"
                ));
                continue;
            }
            if !seen_types.insert(normalized) {
                errors.push(format!(
                    "compatible resource type '{resource_type}' is duplicated"
                ));
            }
        }
        let mut seen_capabilities = std::collections::BTreeSet::new();
        for capability in &self.compatible_capabilities {
            let normalized = capability.trim().to_ascii_lowercase();
            if normalized.is_empty()
                || normalized != *capability
                || normalized.len() > MAX_WORKFLOW_RESOURCE_TYPE_BYTES
                || !normalized.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | ':')
                })
            {
                errors.push(format!(
                    "compatible capability '{capability}' must be lowercase, trimmed, portable and fit within {MAX_WORKFLOW_RESOURCE_TYPE_BYTES} bytes"
                ));
                continue;
            }
            if !seen_capabilities.insert(normalized) {
                errors.push(format!(
                    "compatible capability '{capability}' is duplicated"
                ));
            }
        }
        if let Some(binding_key) = self.default_binding_key.as_deref() {
            let normalized = binding_key.trim().to_ascii_lowercase();
            if normalized.is_empty()
                || normalized != binding_key
                || normalized.len() > MAX_WORKFLOW_RESOURCE_CONFIG_PATH_BYTES
                || !normalized.chars().all(|character| {
                    character.is_ascii_lowercase()
                        || character.is_ascii_digit()
                        || matches!(character, '.' | '-' | '_' | ':')
                })
            {
                errors.push(format!(
                    "defaultBindingKey '{binding_key}' must be lowercase, trimmed, use only letters/digits/dot/dash/underscore/colon and fit within {MAX_WORKFLOW_RESOURCE_CONFIG_PATH_BYTES} bytes"
                ));
            }
            if self.kind != WorkflowManagedResourceKind::Connection {
                errors.push(
                    "defaultBindingKey is currently supported only for connection resources".into(),
                );
            }
        }
        let mut seen_scopes = std::collections::BTreeSet::new();
        for scope in &self.required_scopes {
            let normalized = scope.trim();
            if normalized.is_empty()
                || normalized != scope
                || normalized.chars().any(char::is_control)
            {
                errors.push(format!(
                    "required scope '{scope}' must be a trimmed non-empty value"
                ));
                continue;
            }
            if !seen_scopes.insert(normalized.to_string()) {
                errors.push(format!("required scope '{scope}' is duplicated"));
            }
        }
        errors
    }
}

#[cfg(test)]
#[path = "../tests/unit/workflow_resources.rs"]
mod tests;
