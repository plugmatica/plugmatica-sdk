use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{normalize_workflow_node_type, WorkflowNodeKind, WorkflowResourceBindingDescriptor};

/// Maximum encoded size of one workflow-node JSON Schema.
pub const MAX_WORKFLOW_NODE_SCHEMA_BYTES: usize = 64 * 1024;
/// Maximum nesting depth accepted for source-less workflow-node schemas.
pub const MAX_WORKFLOW_NODE_SCHEMA_DEPTH: usize = 32;

/// Declarative execution target for an action node.
///
/// Business logic remains owned by the plugin or Plugmatica core runtime.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WorkflowNodeExecutor {
    /// Invoke a backend command exported by the owning plugin.
    Command {
        /// Stable backend command key.
        command: String,
    },

    /// Enqueue a backend job exported by the owning plugin.
    Job {
        /// Stable backend job key.
        job: String,
    },

    /// Invoke an operation exposed through a provider point.
    Provider {
        /// Stable provider-point key.
        provider: String,

        /// Operation requested from the provider.
        operation: String,
    },

    /// Execute a Plugmatica core workflow handler.
    ///
    /// This executor kind is reserved for `plugmatica.core` nodes.
    Core {
        /// Stable core runtime handler key.
        handler: String,
    },
}

/// Retry/idempotency semantics declared by a workflow node executor.
///
/// The runtime uses this contract to determine whether automatic retries are
/// safe after a failed or ambiguous execution attempt.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeIdempotency {
    /// The executor can safely receive the same run/node idempotency key again.
    Idempotent,

    /// Runtime must not automatically retry after an ambiguous execution result.
    #[default]
    AtMostOnce,
}

/// Bounded automatic retry policy for a workflow node.
///
/// The policy is applied only when the node declares idempotent execution.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowRetryPolicy {
    /// Maximum number of execution attempts, including the initial attempt.
    #[serde(default = "default_retry_max_attempts")]
    pub max_attempts: u32,

    /// Delay in seconds before the first automatic retry.
    #[serde(default = "default_retry_initial_backoff_seconds")]
    pub initial_backoff_seconds: u32,

    /// Maximum delay in seconds permitted between automatic retries.
    #[serde(default = "default_retry_max_backoff_seconds")]
    pub max_backoff_seconds: u32,
}

impl WorkflowRetryPolicy {
    fn is_default(&self) -> bool {
        self == &Self::default()
    }
}

impl Default for WorkflowRetryPolicy {
    fn default() -> Self {
        Self {
            max_attempts: default_retry_max_attempts(),
            initial_backoff_seconds: default_retry_initial_backoff_seconds(),
            max_backoff_seconds: default_retry_max_backoff_seconds(),
        }
    }
}

fn default_retry_max_attempts() -> u32 {
    3
}
fn default_retry_initial_backoff_seconds() -> u32 {
    1
}
fn default_retry_max_backoff_seconds() -> u32 {
    300
}

/// Source metadata for trigger nodes.
///
/// Event triggers reuse Plugmatica's durable event bus while the remaining
/// variants are handled by core workflow trigger infrastructure.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WorkflowTriggerSource {
    /// Start workflow runs from a Plugmatica durable event.
    Event {
        /// Stable event key exposed by the declaring plugin.
        event: String,
    },

    /// Start workflow runs explicitly through the manual-run API.
    Manual,

    /// Start workflow runs according to a persisted schedule.
    Schedule,

    /// Start workflow runs through an authenticated webhook ingress.
    Webhook,
}

/// Declarative source for one safe authoring-time node-summary field.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeSummarySource {
    /// Read the field from node configuration.
    Config,

    /// Read the field from the effective node input. For command actions that
    /// opt into input defaults, configured defaults are used until a mapping
    /// overrides the same input path.
    Input,
}

/// Safe rendering mode for one descriptor-owned node-summary field.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeSummaryDisplay {
    /// Show whether the field is configured, mapped or still missing.
    #[default]
    State,

    /// Show a bounded scalar configured value. Mapped runtime values are never
    /// exposed on the authoring canvas and render as a mapped state instead.
    Value,

    /// Show the number of configured array items/object members.
    Count,
}

/// One descriptor-owned, source-less node-summary projection.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowNodeSummaryField {
    /// Whether the summary field reads from configuration or effective input.
    pub source: WorkflowNodeSummarySource,

    /// Dot-delimited path in the selected JSON Schema.
    pub path: String,

    /// Optional default human label. The schema title/path is used when omitted.
    #[serde(default)]
    pub label: String,

    /// Optional owner-local i18n message key for the summary label.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_key: Option<String>,

    /// Safe projection style used by the generic workflow editor.
    #[serde(default)]
    pub display: WorkflowNodeSummaryDisplay,
}

/// Descriptor-owned summary hints consumed by source-less workflow editors.
///
/// Summary metadata is intentionally declarative: plugins cannot provide React
/// renderers or arbitrary templates/functions. This keeps authoring portable and
/// prevents mapped runtime values/secrets from being rendered on the canvas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowNodeSummaryDescriptor {
    /// Ordered bounded fields rendered by the generic summary projector.
    #[serde(default)]
    pub fields: Vec<WorkflowNodeSummaryField>,

    /// Append generic required-input readiness (`ready / total`) to the summary.
    #[serde(default)]
    pub required_inputs: bool,
}

/// Source-less workflow node contract contributed by a plugin package.
///
/// The descriptor contains everything the workflow compiler and editor need to
/// understand a node without access to the plugin's source code.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkflowNodeDescriptor {
    /// Stable `<plugin>:<trigger|action|logic>:<key>` identity.
    pub node_type: String,

    /// Human-readable default node title shown when no localized catalogue value is available.
    pub title: String,

    /// Optional owner-local i18n message key for the node title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_key: Option<String>,

    /// Optional longer default description of the node's purpose and behaviour.
    #[serde(default)]
    pub description: String,

    /// Optional owner-local i18n message key for the node description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_key: Option<String>,

    /// Default palette/category grouping used by workflow authoring surfaces.
    #[serde(default)]
    pub category: String,

    /// Optional owner-local i18n message key for the palette category.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category_key: Option<String>,

    /// Optional icon identity used by compatible workflow editors.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,

    /// Structural kind of the workflow node.
    pub kind: WorkflowNodeKind,

    /// JSON Schema describing author-editable node configuration.
    #[serde(default)]
    pub config_schema: Value,

    /// JSON Schema describing the values accepted by the node.
    #[serde(default)]
    pub input_schema: Value,

    /// JSON Schema describing values emitted by the node.
    #[serde(default)]
    pub output_schema: Value,

    /// Permission scopes required to execute this node.
    #[serde(default)]
    pub required_scopes: Vec<String>,

    /// Source-less managed-resource bindings used by this node.
    ///
    /// Each binding points at a field in `config` that stores only an opaque
    /// managed-resource reference. Resource configuration and credentials remain
    /// owned by the platform resource service and never become graph state.
    #[serde(default)]
    pub resource_bindings: Vec<WorkflowResourceBindingDescriptor>,

    /// Execution target for action nodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub executor: Option<WorkflowNodeExecutor>,

    /// Trigger source metadata for trigger nodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<WorkflowTriggerSource>,

    /// Retry/idempotency semantics of the node executor.
    #[serde(default)]
    pub idempotency: WorkflowNodeIdempotency,

    /// Bounded automatic retry policy.
    ///
    /// Applied only to idempotent executors.
    #[serde(default, skip_serializing_if = "WorkflowRetryPolicy::is_default")]
    pub retry_policy: WorkflowRetryPolicy,

    /// Optional safe, descriptor-owned authoring summary projection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<WorkflowNodeSummaryDescriptor>,

    /// Compatibility version owned by the contributor.
    ///
    /// Increment this value for intentional executable contract evolution.
    #[serde(default = "default_contract_version")]
    pub contract_version: u32,

    /// Deterministic SHA-256 digest of the executable workflow-node contract.
    ///
    /// This value is generated by the SDK/build path.
    #[serde(default)]
    pub contract_fingerprint: String,

    /// Whether the node contract is deprecated for new workflow authoring.
    #[serde(default)]
    pub deprecated: bool,

    /// Optional replacement node type recommended for deprecated nodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replacement: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowNodeExecutableContract<'a> {
    node_type: &'a str,
    kind: &'a WorkflowNodeKind,
    config_schema: Value,
    input_schema: Value,
    output_schema: Value,
    required_scopes: &'a [String],
    resource_bindings: &'a [WorkflowResourceBindingDescriptor],
    executor: &'a Option<WorkflowNodeExecutor>,
    trigger: &'a Option<WorkflowTriggerSource>,
    idempotency: &'a WorkflowNodeIdempotency,
    retry_policy: &'a WorkflowRetryPolicy,
    contract_version: u32,
}

pub(crate) fn executable_workflow_schema(schema: &Value) -> Value {
    fn strip_presentation(value: &mut Value) {
        let Some(object) = value.as_object_mut() else {
            return;
        };
        for key in [
            "title",
            "description",
            "$comment",
            "examples",
            "x-plugmatica-placeholder",
            "x-plugmatica-semantic",
            "x-plugmatica-suggestions",
            "x-plugmatica-ui",
            "x-plugmatica-title-key",
            "x-plugmatica-description-key",
        ] {
            object.remove(key);
        }
        for key in [
            "properties",
            "patternProperties",
            "dependentSchemas",
            "$defs",
            "definitions",
        ] {
            if let Some(children) = object.get_mut(key).and_then(Value::as_object_mut) {
                for child in children.values_mut() {
                    strip_presentation(child);
                }
            }
        }
        for key in [
            "additionalProperties",
            "contains",
            "else",
            "if",
            "not",
            "propertyNames",
            "then",
        ] {
            if let Some(child) = object.get_mut(key) {
                if child.is_object() {
                    strip_presentation(child);
                }
            }
        }
        if let Some(items) = object.get_mut("items") {
            if let Some(children) = items.as_array_mut() {
                for child in children {
                    strip_presentation(child);
                }
            } else if items.is_object() {
                strip_presentation(items);
            }
        }
        for key in ["allOf", "anyOf", "oneOf", "prefixItems"] {
            if let Some(children) = object.get_mut(key).and_then(Value::as_array_mut) {
                for child in children {
                    strip_presentation(child);
                }
            }
        }
    }

    let mut schema = schema.clone();
    strip_presentation(&mut schema);
    schema
}

fn summary_schema_path<'a>(schema: &'a Value, path: &str) -> Option<(&'a Value, bool)> {
    let mut current = schema;
    let mut sensitive = current.get("writeOnly").and_then(Value::as_bool) == Some(true)
        || current.get("x-sensitive").and_then(Value::as_bool) == Some(true)
        || current
            .get("x-plugmatica-sensitive")
            .and_then(Value::as_bool)
            == Some(true);
    for segment in path.split('.') {
        if segment.is_empty() {
            return None;
        }
        current = current.get("properties")?.get(segment)?;
        sensitive |= current.get("writeOnly").and_then(Value::as_bool) == Some(true)
            || current.get("x-sensitive").and_then(Value::as_bool) == Some(true)
            || current
                .get("x-plugmatica-sensitive")
                .and_then(Value::as_bool)
                == Some(true);
    }
    Some((current, sensitive))
}

fn summary_schema_types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(value)) => vec![value.as_str()],
        Some(Value::Array(values)) => values.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
}

fn validate_summary_descriptor(
    descriptor: &WorkflowNodeDescriptor,
    summary: &WorkflowNodeSummaryDescriptor,
    errors: &mut Vec<String>,
) {
    if summary.fields.is_empty() && !summary.required_inputs {
        errors.push(format!(
            "workflow node '{}' summary requires fields or requiredInputs=true",
            descriptor.node_type
        ));
    }
    if summary.fields.len() > 4 {
        errors.push(format!(
            "workflow node '{}' summary supports at most 4 fields",
            descriptor.node_type
        ));
    }
    for (index, field) in summary.fields.iter().enumerate() {
        let path = field.path.trim();
        if path.is_empty()
            || path != field.path
            || path.len() > 128
            || path.split('.').any(|segment| segment.is_empty())
        {
            errors.push(format!(
                "workflow node '{}' summary.fields[{index}].path must be a trimmed non-empty dot path up to 128 characters",
                descriptor.node_type
            ));
            continue;
        }
        if field.label.len() > 80 {
            errors.push(format!(
                "workflow node '{}' summary.fields[{index}].label must be at most 80 characters",
                descriptor.node_type
            ));
        }
        if field.label_key.as_ref().is_some_and(|key| {
            key.is_empty()
                || key != key.trim()
                || key.len() > 160
                || key.contains(':')
                || !key.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-')
                })
        }) {
            errors.push(format!(
                "workflow node '{}' summary.fields[{index}].labelKey must be an owner-local i18n key up to 160 bytes",
                descriptor.node_type
            ));
        }
        let root = match field.source {
            WorkflowNodeSummarySource::Config => &descriptor.config_schema,
            WorkflowNodeSummarySource::Input => &descriptor.input_schema,
        };
        let Some((schema, sensitive)) = summary_schema_path(root, path) else {
            errors.push(format!(
                "workflow node '{}' summary.fields[{index}] references unknown {:?} path '{}'",
                descriptor.node_type, field.source, field.path
            ));
            continue;
        };
        let types = summary_schema_types(schema);
        if sensitive && field.display != WorkflowNodeSummaryDisplay::State {
            errors.push(format!(
                "workflow node '{}' summary.fields[{index}] cannot expose sensitive/write-only path '{}'",
                descriptor.node_type, field.path
            ));
        }
        match field.display {
            WorkflowNodeSummaryDisplay::State => {}
            WorkflowNodeSummaryDisplay::Value => {
                if types
                    .iter()
                    .any(|value| *value == "object" || *value == "array")
                    || schema.get("properties").is_some()
                    || schema.get("items").is_some()
                {
                    errors.push(format!(
                        "workflow node '{}' summary.fields[{index}] value display requires a scalar path",
                        descriptor.node_type
                    ));
                }
            }
            WorkflowNodeSummaryDisplay::Count => {
                if !types
                    .iter()
                    .any(|value| *value == "object" || *value == "array")
                    && schema.get("properties").is_none()
                    && schema.get("items").is_none()
                {
                    errors.push(format!(
                        "workflow node '{}' summary.fields[{index}] count display requires an object or array path",
                        descriptor.node_type
                    ));
                }
            }
        }
    }
}

fn default_contract_version() -> u32 {
    1
}

fn validate_schema_shape(
    node_type: &str,
    label: &str,
    schema: &Value,
    depth: usize,
    errors: &mut Vec<String>,
) {
    if schema.is_null() {
        return;
    }
    let Some(object) = schema.as_object() else {
        errors.push(format!(
            "workflow node '{node_type}' {label} must be a JSON Schema object or null"
        ));
        return;
    };
    if label.starts_with("configSchema")
        && (object.get("writeOnly").and_then(Value::as_bool) == Some(true)
            || object.get("x-sensitive").and_then(Value::as_bool) == Some(true)
            || object
                .get("x-plugmatica-sensitive")
                .and_then(Value::as_bool)
                == Some(true))
    {
        errors.push(format!(
            "workflow node '{node_type}' {label} cannot persist sensitive/write-only values"
        ));
    }
    if depth > MAX_WORKFLOW_NODE_SCHEMA_DEPTH {
        errors.push(format!(
            "workflow node '{node_type}' {label} exceeds maximum schema depth {MAX_WORKFLOW_NODE_SCHEMA_DEPTH}"
        ));
        return;
    }

    let valid_types = [
        "object", "array", "string", "number", "integer", "boolean", "null",
    ];
    if let Some(value) = object.get("type") {
        let values = match value {
            Value::String(value) => vec![value.as_str()],
            Value::Array(values) => values.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        if values.is_empty() || values.iter().any(|value| !valid_types.contains(value)) {
            errors.push(format!(
                "workflow node '{node_type}' {label}.type must contain supported JSON value types"
            ));
        }
    }

    let properties = match object.get("properties") {
        Some(Value::Object(properties)) => Some(properties),
        Some(_) => {
            errors.push(format!(
                "workflow node '{node_type}' {label}.properties must be an object"
            ));
            None
        }
        None => None,
    };
    if let Some(properties) = properties {
        for (key, child) in properties {
            if key.trim().is_empty() || key != key.trim() || key.chars().any(char::is_control) {
                errors.push(format!(
                    "workflow node '{node_type}' {label}.properties contains an invalid property name"
                ));
            }
            validate_schema_shape(
                node_type,
                &format!("{label}.properties.{key}"),
                child,
                depth + 1,
                errors,
            );
        }
    }

    if let Some(required) = object.get("required") {
        let Some(required) = required.as_array() else {
            errors.push(format!(
                "workflow node '{node_type}' {label}.required must be an array of property names"
            ));
            return;
        };
        let mut seen = std::collections::BTreeSet::new();
        for item in required {
            let Some(key) = item.as_str() else {
                errors.push(format!(
                    "workflow node '{node_type}' {label}.required must contain only strings"
                ));
                continue;
            };
            if key.trim().is_empty() || key != key.trim() {
                errors.push(format!(
                    "workflow node '{node_type}' {label}.required contains an invalid property name"
                ));
            } else if !seen.insert(key) {
                errors.push(format!(
                    "workflow node '{node_type}' {label}.required contains duplicate property '{key}'"
                ));
            }
            if properties.is_none_or(|properties| !properties.contains_key(key)) {
                errors.push(format!(
                    "workflow node '{node_type}' {label}.required references unknown property '{key}'"
                ));
            }
        }
    }

    if object
        .get("additionalProperties")
        .is_some_and(|value| !value.is_boolean())
    {
        errors.push(format!(
            "workflow node '{node_type}' {label}.additionalProperties must be a boolean"
        ));
    }
    if let Some(items) = object.get("items") {
        validate_schema_shape(
            node_type,
            &format!("{label}.items"),
            items,
            depth + 1,
            errors,
        );
    }
    if object
        .get("enum")
        .is_some_and(|value| !value.as_array().is_some_and(|values| !values.is_empty()))
    {
        errors.push(format!(
            "workflow node '{node_type}' {label}.enum must be a non-empty array"
        ));
    }
}

impl WorkflowNodeDescriptor {
    /// Compute the authoritative digest of executable action-node semantics.
    /// Presentation and lifecycle copy are deliberately excluded.
    pub fn executable_contract_fingerprint(&self) -> String {
        let contract = WorkflowNodeExecutableContract {
            node_type: &self.node_type,
            kind: &self.kind,
            config_schema: executable_workflow_schema(&self.config_schema),
            input_schema: executable_workflow_schema(&self.input_schema),
            output_schema: executable_workflow_schema(&self.output_schema),
            required_scopes: &self.required_scopes,
            resource_bindings: &self.resource_bindings,
            executor: &self.executor,
            trigger: &self.trigger,
            idempotency: &self.idempotency,
            retry_policy: &self.retry_policy,
            contract_version: self.contract_version,
        };
        let bytes = serde_json::to_vec(&contract).expect("workflow node contract serialization");
        format!("{:x}", Sha256::digest(bytes))
    }

    /// Validate this workflow-node descriptor against protocol invariants.
    ///
    /// `owner_plugin` is the plugin key that declares the descriptor. The
    /// returned vector contains every validation error discovered so callers can
    /// report the complete invalid contract rather than failing on the first
    /// problem.
    pub fn validate(&self, owner_plugin: &str) -> Vec<String> {
        let mut errors = Vec::new();
        let normalized = match normalize_workflow_node_type(&self.node_type) {
            Ok(value) => value,
            Err(error) => {
                errors.push(format!("workflow.nodes[{}].type: {error}", self.node_type));
                return errors;
            }
        };
        if normalized != self.node_type {
            errors.push(format!(
                "workflow node '{}' must use its canonical lowercase, trimmed identity '{}'",
                self.node_type, normalized
            ));
        }
        let parts = normalized.split(':').collect::<Vec<_>>();
        if parts[0] != owner_plugin.trim().to_ascii_lowercase() {
            errors.push(format!(
                "workflow node '{}' must be owned by declaring plugin '{}'",
                self.node_type, owner_plugin
            ));
        }
        let identity_kind = match parts[1] {
            "trigger" => WorkflowNodeKind::Trigger,
            "action" => WorkflowNodeKind::Action,
            _ => WorkflowNodeKind::Logic,
        };
        if identity_kind != self.kind {
            errors.push(format!(
                "workflow node '{}' kind does not match its type identity",
                self.node_type
            ));
        }
        let validate_message_key = |label: &str, key: &Option<String>, errors: &mut Vec<String>| {
            if let Some(key) = key {
                let valid = !key.is_empty()
                    && key == key.trim()
                    && key.len() <= 160
                    && !key.contains(':')
                    && key.chars().all(|character| {
                        character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-')
                    });
                if !valid {
                    errors.push(format!(
                        "workflow node '{}' {label} must be an owner-local i18n key up to 160 bytes",
                        self.node_type
                    ));
                }
            }
        };
        validate_message_key("titleKey", &self.title_key, &mut errors);
        validate_message_key("descriptionKey", &self.description_key, &mut errors);
        validate_message_key("categoryKey", &self.category_key, &mut errors);
        if self.title.trim().is_empty() {
            errors.push(format!(
                "workflow node '{}' title is required",
                self.node_type
            ));
        }
        if self.title != self.title.trim() || self.title.chars().count() > 120 {
            errors.push(format!(
                "workflow node '{}' title must be trimmed and at most 120 characters",
                self.node_type
            ));
        }
        if self.description != self.description.trim() || self.description.chars().count() > 1000 {
            errors.push(format!(
                "workflow node '{}' description must be trimmed and at most 1000 characters",
                self.node_type
            ));
        }
        if self.category.trim().is_empty() {
            errors.push(format!(
                "workflow node '{}' category is required",
                self.node_type
            ));
        }
        if self.category != self.category.trim() || self.category.chars().count() > 80 {
            errors.push(format!(
                "workflow node '{}' category must be trimmed and at most 80 characters",
                self.node_type
            ));
        }
        if self.icon.as_ref().is_some_and(|icon| {
            icon.trim().is_empty()
                || icon != icon.trim()
                || icon.len() > 64
                || !icon
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric())
        }) {
            errors.push(format!(
                "workflow node '{}' icon must be a trimmed alphanumeric UI Kit icon token up to 64 bytes",
                self.node_type
            ));
        }
        let mut scopes = std::collections::BTreeSet::new();
        for scope in &self.required_scopes {
            if scope.trim().is_empty()
                || scope != scope.trim()
                || scope.len() > 128
                || scope.chars().any(char::is_control)
            {
                errors.push(format!(
                    "workflow node '{}' required scope '{}' must be a trimmed non-empty value up to 128 bytes",
                    self.node_type, scope
                ));
            } else if !scopes.insert(scope) {
                errors.push(format!(
                    "workflow node '{}' required scope '{}' is duplicated",
                    self.node_type, scope
                ));
            }
        }
        for (label, schema) in [
            ("configSchema", &self.config_schema),
            ("inputSchema", &self.input_schema),
            ("outputSchema", &self.output_schema),
        ] {
            if serde_json::to_vec(schema)
                .map(|value| value.len())
                .unwrap_or(MAX_WORKFLOW_NODE_SCHEMA_BYTES + 1)
                > MAX_WORKFLOW_NODE_SCHEMA_BYTES
            {
                errors.push(format!(
                    "workflow node '{}' {label} exceeds {MAX_WORKFLOW_NODE_SCHEMA_BYTES} bytes",
                    self.node_type
                ));
            } else {
                validate_schema_shape(&self.node_type, label, schema, 0, &mut errors);
            }
        }
        if self.retry_policy.max_attempts == 0 || self.retry_policy.max_attempts > 10 {
            errors.push(format!(
                "workflow node '{}' retryPolicy.maxAttempts must be between 1 and 10",
                self.node_type
            ));
        }
        if self.retry_policy.initial_backoff_seconds == 0
            || self.retry_policy.initial_backoff_seconds > 3600
        {
            errors.push(format!(
                "workflow node '{}' retryPolicy.initialBackoffSeconds must be between 1 and 3600",
                self.node_type
            ));
        }
        if self.retry_policy.max_backoff_seconds < self.retry_policy.initial_backoff_seconds
            || self.retry_policy.max_backoff_seconds > 86400
        {
            errors.push(format!("workflow node '{}' retryPolicy.maxBackoffSeconds must be >= initialBackoffSeconds and <= 86400", self.node_type));
        }
        if self.contract_version == 0 {
            errors.push(format!(
                "workflow node '{}' contractVersion must be greater than zero",
                self.node_type
            ));
        }
        if self.kind == WorkflowNodeKind::Action
            && self.idempotency == WorkflowNodeIdempotency::AtMostOnce
            && self.retry_policy.max_attempts != 1
        {
            errors.push(format!(
                "workflow action '{}' with at-most-once execution must set retryPolicy.maxAttempts to 1",
                self.node_type
            ));
        }
        if !self.contract_fingerprint.is_empty()
            && (self.contract_fingerprint.len() != 64
                || !self
                    .contract_fingerprint
                    .chars()
                    .all(|c| c.is_ascii_hexdigit()))
        {
            errors.push(format!(
                "workflow node '{}' contractFingerprint must be a 64-character SHA-256 hex digest",
                self.node_type
            ));
        }
        if self.kind == WorkflowNodeKind::Action
            && !self.contract_fingerprint.is_empty()
            && self.contract_fingerprint != self.executable_contract_fingerprint()
        {
            errors.push(format!(
                "workflow action '{}' contractFingerprint does not match its executable contract",
                self.node_type
            ));
        }
        if let Some(summary) = &self.summary {
            validate_summary_descriptor(self, summary, &mut errors);
        }
        if let Some(replacement) = &self.replacement {
            if !self.deprecated {
                errors.push(format!(
                    "workflow node '{}' cannot declare a replacement unless it is deprecated",
                    self.node_type
                ));
            }
            match normalize_workflow_node_type(replacement) {
                Ok(value) if value != *replacement => errors.push(format!(
                    "workflow node '{}' replacement must use its canonical lowercase, trimmed identity '{}'",
                    self.node_type, value
                )),
                Ok(value) if value == normalized => errors.push(format!(
                    "workflow node '{}' replacement cannot reference itself",
                    self.node_type
                )),
                Ok(value) if value.split(':').next() != normalized.split(':').next() => {
                    errors.push(format!(
                        "workflow node '{}' replacement must be owned by the same plugin",
                        self.node_type
                    ));
                }
                Err(error) => errors.push(format!(
                    "workflow node '{}' replacement is invalid: {error}",
                    self.node_type
                )),
                _ => {}
            }
        }
        let mut resource_paths = std::collections::BTreeSet::new();
        for (index, binding) in self.resource_bindings.iter().enumerate() {
            for error in binding.validate() {
                errors.push(format!(
                    "workflow node '{}' resourceBindings[{index}]: {error}",
                    self.node_type
                ));
            }
            if !resource_paths.insert(binding.config_path.as_str()) {
                errors.push(format!(
                    "workflow node '{}' resourceBindings[{index}] duplicates configPath '{}'",
                    self.node_type, binding.config_path
                ));
            }
            match summary_schema_path(&self.config_schema, &binding.config_path) {
                Some((schema, sensitive)) => {
                    if sensitive {
                        errors.push(format!(
                            "workflow node '{}' resourceBindings[{index}] cannot target sensitive/write-only config path '{}'",
                            self.node_type, binding.config_path
                        ));
                    }
                    let types = summary_schema_types(schema);
                    if !types.iter().any(|value| *value == "object") && schema.get("properties").is_none() {
                        errors.push(format!(
                            "workflow node '{}' resourceBindings[{index}] configPath '{}' must be an object field containing a managed-resource reference",
                            self.node_type, binding.config_path
                        ));
                    }
                }
                None => errors.push(format!(
                    "workflow node '{}' resourceBindings[{index}] references unknown config path '{}'",
                    self.node_type, binding.config_path
                )),
            }
        }
        match self.kind {
            WorkflowNodeKind::Trigger => {
                if self.trigger.is_none() {
                    errors.push(format!(
                        "workflow trigger '{}' requires trigger metadata",
                        self.node_type
                    ));
                }
                if self.executor.is_some() {
                    errors.push(format!(
                        "workflow trigger '{}' cannot declare an executor",
                        self.node_type
                    ));
                }
                if owner_plugin != "plugmatica.core"
                    && !matches!(
                        self.trigger.as_ref(),
                        Some(WorkflowTriggerSource::Event { .. })
                    )
                {
                    errors.push(format!(
                        "workflow trigger '{}' must use an owned event; manual, schedule and webhook ingress are reserved for plugmatica.core",
                        self.node_type
                    ));
                }
            }
            WorkflowNodeKind::Action => {
                if self.executor.is_none() {
                    errors.push(format!(
                        "workflow action '{}' requires an executor",
                        self.node_type
                    ));
                }
                if self.trigger.is_some() {
                    errors.push(format!(
                        "workflow action '{}' cannot declare trigger metadata",
                        self.node_type
                    ));
                }
                if owner_plugin != "plugmatica.core"
                    && !matches!(
                        self.executor.as_ref(),
                        Some(
                            WorkflowNodeExecutor::Command { .. } | WorkflowNodeExecutor::Job { .. }
                        )
                    )
                {
                    errors.push(format!(
                        "workflow action '{}' must use an owning-plugin command or job executor",
                        self.node_type
                    ));
                }
            }
            WorkflowNodeKind::Logic => {
                if owner_plugin != "plugmatica.core" {
                    errors.push(format!(
                        "workflow logic node '{}' is reserved for plugmatica.core",
                        self.node_type
                    ));
                }
            }
        }
        errors
    }
}

#[cfg(test)]
#[path = "../tests/unit/workflow_nodes.rs"]
mod tests;
