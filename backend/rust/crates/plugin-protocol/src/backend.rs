use crate::{
    normalize_plugin_http_method, AccessPolicy, FieldSensitivity, PluginRoutePattern,
    PLUGIN_DESCRIPTOR_VERSION, PLUGIN_HOST_CALL_ABI_VERSION, PLUGIN_INVOCATION_ABI_VERSION,
    PLUGIN_PROTOCOL_VERSION,
};
use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

/// Maximum serialized backend descriptor size accepted by tooling and runtime package inspection.
pub const MAX_BACKEND_DESCRIPTOR_BYTES: usize = 4 * 1024 * 1024;

/// Default and maximum page sizes for managed entity list queries.
pub const ENTITY_QUERY_DEFAULT_LIMIT: u64 = 100;
/// Public constant for entity query max limit.
pub const ENTITY_QUERY_MAX_LIMIT: u64 = 500;

/// Physical columns owned by Plugmatica managed storage. Plugin-authored field
/// names are normalized before comparison, so camelCase aliases such as
/// `createdBy` are reserved as well.
pub const RESERVED_MANAGED_ENTITY_COLUMNS: [&str; 7] = [
    "scope_kind",
    "scope_key",
    "pid",
    "revision",
    "schema_version",
    "created_by",
    "updated_by",
];

/// Normalize a logical field name the same way managed storage projects it to
/// a readable SQL identifier.
pub fn managed_storage_identifier(value: &str) -> String {
    let chars = value.trim().chars().collect::<Vec<_>>();
    let mut output = String::with_capacity(chars.len() + 8);
    let mut previous_was_separator = true;

    for (index, character) in chars.iter().copied().enumerate() {
        if character.is_ascii_alphanumeric() {
            let previous = index
                .checked_sub(1)
                .and_then(|value| chars.get(value))
                .copied();
            let next = chars.get(index + 1).copied();
            let camel_boundary = character.is_ascii_uppercase()
                && previous.is_some_and(|value| {
                    value.is_ascii_lowercase()
                        || value.is_ascii_digit()
                        || (value.is_ascii_uppercase()
                            && next.is_some_and(|next| next.is_ascii_lowercase()))
                });

            if camel_boundary && !previous_was_separator && !output.is_empty() {
                output.push('_');
            }
            output.push(character.to_ascii_lowercase());
            previous_was_separator = false;
        } else if !previous_was_separator && !output.is_empty() {
            output.push('_');
            previous_was_separator = true;
        }
    }

    while output.ends_with('_') {
        output.pop();
    }
    output
}

/// Reserved managed column for field.
pub fn reserved_managed_column_for_field(field_name: &str) -> Option<&'static str> {
    let normalized = managed_storage_identifier(field_name);
    RESERVED_MANAGED_ENTITY_COLUMNS
        .iter()
        .copied()
        .find(|reserved| *reserved == normalized)
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported backend surface values.
pub enum BackendSurface {
    /// Selects the entity form of `BackendSurface`.
    Entity,
    /// Selects the command form of `BackendSurface`.
    Command,
    /// Selects the query form of `BackendSurface`.
    Query,
    /// Selects the provider form of `BackendSurface`.
    Provider,
    /// Selects the route form of `BackendSurface`.
    Route,
    /// Selects the job form of `BackendSurface`.
    Job,
    /// Selects the custom form of `BackendSurface`.
    Custom,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported backend operation phase values.
pub enum BackendOperationPhase {
    /// Runs before the target operation.
    Before,
    /// Runs after the target operation succeeds.
    After,
    /// Runs when the target operation fails.
    Error,
    /// Runs after the target operation regardless of outcome.
    Finally,
}

impl BackendOperationPhase {
    /// Public constant for all.
    pub const ALL: [Self; 4] = [Self::Before, Self::After, Self::Error, Self::Finally];

    /// Returns str for this value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Before => "before",
            Self::After => "after",
            Self::Error => "error",
            Self::Finally => "finally",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Provider-independent backend operation target semantics.
///
/// The contract requirement is matched against the versioned operation
/// contract published by an enabled backend callable.
pub struct BackendOperationCapabilityTarget {
    #[serde(default = "default_true")]
    /// Whether absence of a compatible provider makes the consumer invalid.
    pub required: bool,
    /// Versioned public operation contract required by the consumer.
    pub contract: BackendContractRequirement,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of backend operation target.
///
/// A target is either direct (`plugin`) or capability-resolved (`capability`).
/// Capability targets preserve the semantic surface/key/operation identity but
/// do not name the plugin that currently owns the compatible operation.
pub struct BackendOperationTarget {
    /// Concrete plugin key for an intentionally direct operation target.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub plugin: String,
    /// Provider-independent operation target semantics. Mutually exclusive with `plugin`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capability: Option<BackendOperationCapabilityTarget>,
    /// Surface associated with this `BackendOperationTarget`.
    pub surface: BackendSurface,
    /// Stable key for this value.
    pub key: String,
    /// Operation represented by this value.
    pub operation: String,
}

impl BackendOperationTarget {
    /// Creates a direct operation target owned by a concrete plugin.
    pub fn new(
        plugin: impl Into<String>,
        surface: BackendSurface,
        key: impl Into<String>,
        operation: impl Into<String>,
    ) -> Self {
        Self {
            plugin: plugin.into(),
            capability: None,
            surface,
            key: key.into(),
            operation: operation.into(),
        }
    }

    /// Creates a provider-independent operation target resolved from the
    /// semantic operation identity plus a versioned public contract.
    pub fn capability(
        surface: BackendSurface,
        key: impl Into<String>,
        operation: impl Into<String>,
        contract: BackendContractRequirement,
        required: bool,
    ) -> Self {
        Self {
            plugin: String::new(),
            capability: Some(BackendOperationCapabilityTarget { required, contract }),
            surface,
            key: key.into(),
            operation: operation.into(),
        }
    }

    /// Returns the concrete target plugin when this is a direct target.
    pub fn direct_plugin(&self) -> Option<&str> {
        let plugin = self.plugin.trim();
        (!plugin.is_empty()).then_some(plugin)
    }

    /// Returns provider-independent target semantics when present.
    pub fn target_capability(&self) -> Option<&BackendOperationCapabilityTarget> {
        self.capability.as_ref()
    }

    /// Validates the direct/capability target shape.
    pub fn validation_errors(&self, label: &str) -> Vec<String> {
        let mut errors = Vec::new();
        let plugin_declared = !self.plugin.trim().is_empty();
        let capability_declared = self.capability.is_some();
        if plugin_declared == capability_declared {
            errors.push(format!(
                "{label} must declare exactly one of plugin or capability"
            ));
        }
        if let Some(capability) = &self.capability {
            errors.extend(
                capability
                    .contract
                    .validation_errors(&format!("{label}.capability.contract")),
            );
            let expected_operation = match self.surface {
                BackendSurface::Command | BackendSurface::Query => Some("execute"),
                BackendSurface::Job => Some("run"),
                _ => None,
            };
            match expected_operation {
                None => errors.push(format!(
                    "{label}.capability currently supports only command, query and job surfaces"
                )),
                Some(expected) if self.operation.trim() != expected => errors.push(format!(
                    "{label}.operation must be '{expected}' for capability-targeted {:?}",
                    self.surface
                )),
                Some(_) => {}
            }
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of backend event target.
pub struct BackendEventTarget {
    /// Plugin key that owns or targets this value.
    pub plugin: String,
    /// Event key addressed by this contract.
    pub event: String,
}

impl BackendEventTarget {
    /// Creates a new value.
    pub fn new(plugin: impl Into<String>, event: impl Into<String>) -> Self {
        Self {
            plugin: plugin.into(),
            event: event.into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Provider-independent capability selector for a backend provider target.
pub struct BackendCapabilityTarget {
    /// Whether exactly one compatible enabled provider is required.
    #[serde(default = "default_true")]
    pub required: bool,
}

impl Default for BackendCapabilityTarget {
    fn default() -> Self {
        Self { required: true }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of provider target.
///
/// A target is either direct (`plugin` + `provider`) or capability-resolved
/// (`capability` + `provider`). The contribution's `contract` requirement is
/// used to select a compatible provider point at runtime.
pub struct ProviderTarget {
    /// Concrete plugin key for an intentionally direct provider target.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub plugin: String,
    /// Provider-independent target semantics. Mutually exclusive with `plugin`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability: Option<BackendCapabilityTarget>,
    /// Provider key addressed by this contract.
    pub provider: String,
}

impl ProviderTarget {
    /// Creates a direct provider target owned by a concrete plugin.
    pub fn new(plugin: impl Into<String>, provider: impl Into<String>) -> Self {
        Self {
            plugin: plugin.into(),
            capability: None,
            provider: provider.into(),
        }
    }

    /// Creates a provider-independent target resolved from provider key + contract.
    pub fn capability(provider: impl Into<String>, required: bool) -> Self {
        Self {
            plugin: String::new(),
            capability: Some(BackendCapabilityTarget { required }),
            provider: provider.into(),
        }
    }

    /// Returns the concrete target plugin when this is a direct target.
    pub fn direct_plugin(&self) -> Option<&str> {
        let plugin = self.plugin.trim();
        (!plugin.is_empty()).then_some(plugin)
    }

    /// Returns provider-independent target semantics when present.
    pub fn target_capability(&self) -> Option<&BackendCapabilityTarget> {
        self.capability.as_ref()
    }

    /// Validates the direct/capability target shape.
    pub fn validation_errors(&self, label: &str) -> Vec<String> {
        let mut errors = Vec::new();
        let plugin_declared = !self.plugin.is_empty();
        let capability = self.capability.is_some();
        if plugin_declared == capability {
            errors.push(format!(
                "{label} must declare exactly one of plugin or capability"
            ));
        }
        if plugin_declared && self.plugin.trim().is_empty() {
            errors.push(format!("{label}.plugin cannot be empty or whitespace"));
        }
        if self.provider.trim().is_empty() {
            errors.push(format!("{label}.provider cannot be empty"));
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported entity scope values.
pub enum EntityScope {
    #[default]
    /// Selects the context form of `EntityScope`.
    Context,
    /// Selects the runtime form of `EntityScope`.
    Runtime,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported entity field kind values.
pub enum EntityFieldKind {
    /// Selects the ID form of `EntityFieldKind`.
    Id,
    /// Selects the blob ref form of `EntityFieldKind`.
    BlobRef,
    /// Selects the entity ref form of `EntityFieldKind`.
    EntityRef,
    /// Selects the string form of `EntityFieldKind`.
    String,
    /// Selects the integer form of `EntityFieldKind`.
    Integer,
    /// Selects the number form of `EntityFieldKind`.
    Number,
    /// Selects the boolean form of `EntityFieldKind`.
    Boolean,
    /// Selects the date form of `EntityFieldKind`.
    Date,
    /// Selects the date time form of `EntityFieldKind`.
    DateTime,
    /// Selects the JSON form of `EntityFieldKind`.
    Json,
}

/// Field-level cross-plugin access.
///
/// `Normal` fields are readable/writable through public entity operations.
/// `Sensitive` fields are redacted from cross-plugin reads and writes unless
/// the source plugin owns the declared capability. `Secret` fields never cross
/// a plugin boundary, regardless of capability.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityFieldAccess {
    /// Sensitivity associated with this `EntityFieldAccess`.
    pub sensitivity: FieldSensitivity,
    /// Read capability associated with this `EntityFieldAccess`.
    pub read_capability: Option<String>,
    /// Write capability associated with this `EntityFieldAccess`.
    pub write_capability: Option<String>,
}

impl Default for EntityFieldAccess {
    fn default() -> Self {
        Self {
            sensitivity: FieldSensitivity::Normal,
            read_capability: None,
            write_capability: None,
        }
    }
}

/// Scalar value used for a host-managed field backfill or creation default.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum EntityMigrationValue {
    /// A string value.
    String(String),
    /// A signed 64-bit integer value.
    Integer(i64),
    /// A boolean value.
    Boolean(bool),
}

/// Host-managed backfill for an added required field or a nullable-to-required transition.
/// Existing non-null values are retained. This declaration is not a creation default.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum EntityFieldMigration {
    /// Populate missing values with a constant of the field's declared kind.
    Constant {
        /// Value to persist for existing missing records.
        value: EntityMigrationValue,
    },
    /// Copy a required field of the same kind from the same persisted entity.
    Copy {
        /// Serialized name of the source field.
        field: String,
    },
}

/// Value supplied by the host when an ordinary entity creation omits a field.
/// Explicit values (including null) are not replaced. This is not a migration.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum EntityFieldDefault {
    /// Supply a typed constant.
    Constant {
        /// Value to use when the field is omitted.
        value: EntityMigrationValue,
    },
    /// Copy an explicitly supplied ordinary required field in the same entity.
    Copy {
        /// Serialized name of the source field.
        field: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the entity field contract exposed to the Plugmatica runtime.
pub struct EntityFieldDescriptor {
    /// Current developer/API name of the field.
    pub name: String,
    /// Previous field name when this release explicitly renames the field.
    ///
    /// This marker is transitional: declare it on the schema version that
    /// performs the rename, then remove it on later versions once the current
    /// name is established. The host persists the field lineage itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rename_from: Option<String>,
    /// Backfill declaration for the schema version introducing a required field.
    /// Omit on subsequent schema versions once the transition is established.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub migration: Option<EntityFieldMigration>,
    /// Default for omitted values on ordinary creation. Not applied to updates, seeds or imports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creation_default: Option<EntityFieldDefault>,

    /// Kind discriminator for this value.
    pub kind: EntityFieldKind,
    /// Required logical target for `EntityRef` fields and absent for every
    /// other field kind. No physical cross-plugin foreign key is created.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entity_ref: Option<crate::EntityRefTarget>,
    /// Nullable associated with this `EntityFieldDescriptor`.
    pub nullable: bool,
    /// Stable identifier for this value.
    pub id: bool,
    /// Indexed associated with this `EntityFieldDescriptor`.
    pub indexed: bool,
    #[serde(default)]
    /// Access associated with this `EntityFieldDescriptor`.
    pub access: EntityFieldAccess,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the entity removed field contract exposed to the Plugmatica runtime.
pub struct EntityRemovedFieldDescriptor {
    /// Stable/original field name being retired. Data is retained physically.
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Describes the entity contract exposed to the Plugmatica runtime.
pub struct EntityDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Schema version used to interpret this value.
    pub schema_version: u32,
    /// Execution or ownership scope associated with this value.
    pub scope: EntityScope,
    /// Access associated with this `EntityDescriptor`.
    pub access: AccessPolicy,
    /// Field definitions that make up this schema.
    pub fields: Vec<EntityFieldDescriptor>,

    /// Fields intentionally retired by this schema. Retiring a field removes
    /// it from the current contract but never drops its persisted column/data.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removed_fields: Vec<EntityRemovedFieldDescriptor>,

    /// Exceptional operation restrictions only. Missing entries inherit the
    /// entity's access policy. Standard entity operations exist automatically.
    pub operation_access: BTreeMap<String, AccessPolicy>,
    /// Explicit owner grant for host-managed Activity associations (opt-in).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<crate::ActivitySubjectPolicy>,
    /// Opt-in, owner-granted generic typed entity relationships.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relationships: Option<crate::EntityRelationshipPolicy>,
}

impl Default for EntityDescriptor {
    fn default() -> Self {
        Self {
            key: String::new(),
            schema_version: 1,
            scope: EntityScope::Context,
            access: AccessPolicy::public(),
            fields: Vec::new(),
            removed_fields: Vec::new(),
            operation_access: BTreeMap::new(),
            activity: None,
            relationships: None,
        }
    }
}

/// Logical target of an entity augmentation.
///
/// Augmentations may target a root entity directly or another augmentation.
/// The runtime resolves the chain to one root entity while keeping each
/// contributor's fields/storage ownership separate.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported entity augmentation target values.
pub enum EntityAugmentationTarget {
    /// Selects the entity form of `EntityAugmentationTarget`.
    Entity {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Entity key addressed by this value.
        entity: String,
    },
    /// Selects the augmentation form of `EntityAugmentationTarget`.
    Augmentation {
        /// Plugin key that owns or targets this value.
        plugin: String,
        /// Augmentation associated with this `EntityAugmentationTarget`.
        augmentation: String,
    },
}

impl EntityAugmentationTarget {
    /// Returns the plugin key targeted by this augmentation.
    pub fn plugin(&self) -> &str {
        match self {
            Self::Entity { plugin, .. } | Self::Augmentation { plugin, .. } => plugin,
        }
    }
}

/// Fields contributed to another plugin entity without changing the owner's
/// descriptor or physical table. The root entity supplies identity, scope and
/// operation access. An augmentation therefore cannot declare an id field or
/// a separate entity scope.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityAugmentationDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Schema version used to interpret this value.
    pub schema_version: u32,
    /// Target addressed by this contract.
    pub target: EntityAugmentationTarget,
    /// Field definitions that make up this schema.
    pub fields: Vec<EntityFieldDescriptor>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    /// Fields removed by this schema version.
    pub removed_fields: Vec<EntityRemovedFieldDescriptor>,
}

impl EntityDescriptor {
    /// Public constant for standard operations.
    pub const STANDARD_OPERATIONS: [&'static str; 7] = [
        "create", "update", "delete", "get", "list", "import", "export",
    ];

    /// Operation policy.
    pub fn operation_policy(&self, operation: &str) -> &AccessPolicy {
        self.operation_access.get(operation).unwrap_or(&self.access)
    }

    /// Lifecycle event key.
    pub fn lifecycle_event_key(&self, operation: &str) -> Option<String> {
        let suffix = match operation {
            "create" => "created",
            "update" => "updated",
            "delete" => "deleted",
            _ => return None,
        };
        Some(format!("entity.{}.{}", self.key, suffix))
    }

    /// Id field.
    pub fn id_field(&self) -> Option<&EntityFieldDescriptor> {
        self.fields.iter().find(|field| field.id)
    }

    /// Returns the field descriptor with the supplied serialized field name.
    pub fn field(&self, name: &str) -> Option<&EntityFieldDescriptor> {
        self.fields.iter().find(|field| field.name == name)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the backend route contract exposed to the Plugmatica runtime.
pub struct BackendRouteDescriptor {
    /// Normalized HTTP method.
    pub method: String,
    /// Normalized path associated with this value.
    pub path: String,
    /// Handler associated with this `BackendRouteDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Access associated with this `BackendRouteDescriptor`.
    pub access: AccessPolicy,
}
#[derive(Clone, Debug, PartialEq, Eq)]
/// Supported backend route resolution values.
pub enum BackendRouteResolution<'a> {
    /// Selects the matched form of `BackendRouteResolution`.
    Matched(&'a BackendRouteDescriptor),
    /// Selects the method not allowed form of `BackendRouteResolution`.
    MethodNotAllowed {
        #[doc = "HTTP methods accepted by the matched route path."]
        allowed: Vec<String>,
    },
    /// Selects the not found form of `BackendRouteResolution`.
    NotFound,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the backend callable contract exposed to the Plugmatica runtime.
pub struct BackendCallableDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Handler associated with this `BackendCallableDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Access associated with this `BackendCallableDescriptor`.
    pub access: AccessPolicy,
    /// Optional versioned public contract used for provider-independent
    /// operation-hook targeting. Normal command/query/job invocation continues
    /// to use `key`; publishing a contract does not change the callable API.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract: Option<BackendContractDefinition>,
}

/// A named operation on a plugin-defined backend surface.
///
/// Custom operations are intentionally explicit rather than an untyped escape
/// hatch: both the surface key and operation key are part of the installed
/// descriptor, each operation has an access policy, and hooks target the same
/// stable pair.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BackendCustomOperationDescriptor {
    /// Surface associated with this `BackendCustomOperationDescriptor`.
    pub surface: String,
    /// Operation represented by this value.
    pub operation: String,
    /// Handler associated with this `BackendCustomOperationDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Access associated with this `BackendCustomOperationDescriptor`.
    pub access: AccessPolicy,
}

/// Exact semantic version of a public backend contract exposed by a plugin.
///
/// Contract identity is independent from the owning plugin and concrete
/// provider/callable key. Provider points and versioned callable operations use
/// the same contract model so consumers can resolve compatible owners without
/// importing or naming their plugin packages.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BackendContractDefinition {
    /// Stable identifier for this value.
    pub id: String,
    /// Version associated with this contract.
    pub version: String,
}

impl BackendContractDefinition {
    /// Creates a new value.
    pub fn new(id: impl Into<String>, version: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            version: version.into(),
        }
    }

    /// Returns every validation error found in this value.
    pub fn validation_errors(&self, label: &str) -> Vec<String> {
        let mut errors = validate_backend_contract_id(&self.id, &format!("{label}.id"));
        if let Err(error) = Version::parse(self.version.trim()) {
            errors.push(format!(
                "{label}.version must be a semantic version: {error}"
            ));
        }
        errors
    }

    /// Compatibility errors.
    pub fn compatibility_errors(
        &self,
        requirement: &BackendContractRequirement,
        label: &str,
    ) -> Vec<String> {
        let mut errors = self.validation_errors(&format!("{label}.definition"));
        errors.extend(requirement.validation_errors(&format!("{label}.requirement")));

        if self.id.trim() != requirement.id.trim() {
            errors.push(format!(
                "{label} contract id '{}' does not match target contract '{}'",
                requirement.id, self.id
            ));
            return errors;
        }

        let (Ok(version), Ok(requirement_version)) = (
            Version::parse(self.version.trim()),
            VersionReq::parse(requirement.version.trim()),
        ) else {
            return errors;
        };

        if !requirement_version.matches(&version) {
            errors.push(format!(
                "{label} contract version requirement '{}' does not accept target version '{}'",
                requirement_version, version
            ));
        }
        errors
    }
}

/// Backend contract identity and compatible semantic-version range required by
/// a provider contribution or capability-resolved backend operation target.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BackendContractRequirement {
    /// Stable identifier for this value.
    pub id: String,
    /// Version associated with this contract.
    pub version: String,
}

impl BackendContractRequirement {
    /// Creates a new value.
    pub fn new(id: impl Into<String>, version: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            version: version.into(),
        }
    }

    /// Returns every validation error found in this value.
    pub fn validation_errors(&self, label: &str) -> Vec<String> {
        let mut errors = validate_backend_contract_id(&self.id, &format!("{label}.id"));
        if let Err(error) = VersionReq::parse(self.version.trim()) {
            errors.push(format!(
                "{label}.version must be a valid semantic-version requirement: {error}"
            ));
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the provider point contract exposed to the Plugmatica runtime.
pub struct ProviderPointDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Contract associated with this `ProviderPointDescriptor`.
    pub contract: BackendContractDefinition,
    #[serde(default)]
    /// Access associated with this `ProviderPointDescriptor`.
    pub access: AccessPolicy,
    /// `true` resolves every compatible contribution as an ordered fan-out.
    /// `false` permits zero or one enabled contribution per execution scope.
    #[serde(default = "default_true")]
    pub multiple: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the provider contribution contract exposed to the Plugmatica runtime.
pub struct ProviderContributionDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Target addressed by this contract.
    pub target: ProviderTarget,
    /// Contract associated with this `ProviderContributionDescriptor`.
    pub contract: BackendContractRequirement,
    /// Handler associated with this `ProviderContributionDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Order associated with this `ProviderContributionDescriptor`.
    pub order: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Workflow automation policy owned by a backend event declaration.
pub struct WorkflowEventPolicy {
    /// Whether workflows may subscribe to this event as a trigger.
    pub triggerable: bool,
    /// Whether workflows may publish this event through the delegated Emit Event path.
    /// The runtime checks the event contract version and fingerprint, payload schema, and required actor scopes.
    pub publishable: bool,
    /// Actor permission scopes required by workflow automation using this event.
    pub required_scopes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the backend event contract exposed to the Plugmatica runtime.
pub struct BackendEventDescriptor {
    /// Stable key for this value.
    pub key: String,
    #[serde(default)]
    /// Access associated with this `BackendEventDescriptor`.
    pub access: AccessPolicy,
    /// Human-readable default event title used by source-less tooling.
    #[serde(default)]
    pub title: String,
    /// Optional owner-local i18n message key for the event title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_key: Option<String>,
    /// Optional longer default description of the event semantics.
    #[serde(default)]
    pub description: String,
    /// Optional owner-local i18n message key for the event description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_key: Option<String>,
    /// JSON Schema describing the durable event payload.
    #[serde(default)]
    pub payload_schema: Value,
    /// Compatibility version owned by the event publisher.
    #[serde(default = "default_event_contract_version")]
    pub contract_version: u32,
    /// Deterministic SHA-256 digest of the event contract.
    #[serde(default)]
    pub contract_fingerprint: String,
    /// Explicit workflow automation policy. Events are not workflow-visible by default.
    #[serde(default)]
    pub workflow: WorkflowEventPolicy,
    /// Producer-owned, versioned Activity contribution opt-in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<crate::ActivityEventOptIn>,
}

impl BackendEventDescriptor {
    /// Compute the authoritative digest of the executable typed event contract.
    ///
    /// Presentation copy and localization keys are deliberately excluded so
    /// translating or rewording an event does not invalidate published workflows.
    pub fn generated_contract_fingerprint(&self) -> String {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct ExecutableEventContract<'a> {
            key: &'a str,
            access: &'a AccessPolicy,
            payload_schema: Value,
            contract_version: u32,
            workflow: &'a WorkflowEventPolicy,
            #[serde(skip_serializing_if = "Option::is_none")]
            activity: Option<&'a crate::ActivityEventOptIn>,
        }

        let contract = ExecutableEventContract {
            key: &self.key,
            access: &self.access,
            payload_schema: crate::workflow_nodes::executable_workflow_schema(&self.payload_schema),
            contract_version: self.contract_version,
            workflow: &self.workflow,
            activity: self.activity.as_ref(),
        };
        let bytes = serde_json::to_vec(&contract).expect("event descriptor serialization");
        format!("{:x}", Sha256::digest(bytes))
    }
}

const fn default_event_contract_version() -> u32 {
    1
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the event subscription contract exposed to the Plugmatica runtime.
pub struct EventSubscriptionDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Target addressed by this contract.
    pub target: BackendEventTarget,
    /// Handler associated with this `EventSubscriptionDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Order associated with this `EventSubscriptionDescriptor`.
    pub order: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the operation hook contract exposed to the Plugmatica runtime.
pub struct OperationHookDescriptor {
    /// Stable key for this value.
    pub key: String,
    /// Target addressed by this contract.
    pub target: BackendOperationTarget,
    /// Phases associated with this `OperationHookDescriptor`.
    pub phases: Vec<BackendOperationPhase>,
    /// Handler associated with this `OperationHookDescriptor`.
    pub handler: String,
    #[serde(default)]
    /// Order associated with this `OperationHookDescriptor`.
    pub order: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Describes the plugin backend contract exposed to the Plugmatica runtime.
pub struct PluginBackendDescriptor {
    /// Descriptor version associated with this `PluginBackendDescriptor`.
    pub descriptor_version: u32,
    /// Invocation ABI version associated with this `PluginBackendDescriptor`.
    pub invocation_abi_version: u32,
    /// Host call ABI version associated with this `PluginBackendDescriptor`.
    pub host_call_abi_version: u32,
    /// Protocol version associated with this `PluginBackendDescriptor`.
    pub protocol_version: String,
    /// Entity contracts declared by the plugin.
    pub entities: Vec<EntityDescriptor>,
    /// Entity augmentations associated with this `PluginBackendDescriptor`.
    pub entity_augmentations: Vec<EntityAugmentationDescriptor>,
    /// HTTP route contracts declared by the plugin.
    pub routes: Vec<BackendRouteDescriptor>,
    /// Command contracts declared by the plugin.
    pub commands: Vec<BackendCallableDescriptor>,
    /// Query contracts declared by the plugin.
    pub queries: Vec<BackendCallableDescriptor>,
    /// Provider points associated with this `PluginBackendDescriptor`.
    pub provider_points: Vec<ProviderPointDescriptor>,
    /// Provider contributions associated with this `PluginBackendDescriptor`.
    pub provider_contributions: Vec<ProviderContributionDescriptor>,
    /// Event contracts declared by the plugin.
    pub events: Vec<BackendEventDescriptor>,
    /// Subscriptions associated with this `PluginBackendDescriptor`.
    pub subscriptions: Vec<EventSubscriptionDescriptor>,
    /// Operation hooks associated with this `PluginBackendDescriptor`.
    pub operation_hooks: Vec<OperationHookDescriptor>,
    /// Job contracts declared by the plugin.
    pub jobs: Vec<BackendCallableDescriptor>,
    /// Custom operations associated with this `PluginBackendDescriptor`.
    pub custom_operations: Vec<BackendCustomOperationDescriptor>,
    /// Source-less managed connection type contracts contributed by this plugin.
    #[serde(default)]
    pub connection_types: Vec<crate::ConnectionTypeDescriptor>,
    /// Plugin-owned configuration variable definitions (not their values).
    #[serde(default)]
    pub configuration_variables: Vec<crate::ConfigurationVariableDescriptor>,
    /// Workflow trigger/action contracts generated from the backend registry.
    #[serde(default)]
    pub workflow_nodes: Vec<crate::WorkflowNodeDescriptor>,
    /// Validation errors associated with this `PluginBackendDescriptor`.
    pub validation_errors: Vec<String>,
}
impl PluginBackendDescriptor {
    /// Current contract errors.
    pub fn current_contract_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();

        if self.descriptor_version != PLUGIN_DESCRIPTOR_VERSION {
            errors.push(format!(
                "descriptorVersion must be {}, found {}",
                PLUGIN_DESCRIPTOR_VERSION, self.descriptor_version
            ));
        }
        if self.invocation_abi_version != PLUGIN_INVOCATION_ABI_VERSION {
            errors.push(format!(
                "invocationAbiVersion must be {}, found {}",
                PLUGIN_INVOCATION_ABI_VERSION, self.invocation_abi_version
            ));
        }
        if self.host_call_abi_version != PLUGIN_HOST_CALL_ABI_VERSION {
            errors.push(format!(
                "hostCallAbiVersion must be {}, found {}",
                PLUGIN_HOST_CALL_ABI_VERSION, self.host_call_abi_version
            ));
        }
        if self.protocol_version.trim() != PLUGIN_PROTOCOL_VERSION {
            errors.push(format!(
                "protocolVersion must be '{}', found '{}'",
                PLUGIN_PROTOCOL_VERSION, self.protocol_version
            ));
        }
        errors.extend(self.validation_errors.iter().cloned());
        let owner = self
            .connection_types
            .first()
            .map(|item| item.key.as_str())
            .or_else(|| {
                self.configuration_variables
                    .first()
                    .map(|item| item.key.as_str())
            })
            .and_then(|key| key.split(':').next())
            .unwrap_or_default();
        errors.extend(crate::validate_connection_types(
            owner,
            &self.connection_types,
        ));
        errors.extend(crate::validate_configuration_variables(
            owner,
            &self.configuration_variables,
        ));
        // OAuth credential references must bind to the same plugin's validated
        // secret JSON declarations. Frontend metadata cannot grant ENV access.
        for connection in &self.connection_types {
            if connection.transport != "oauth" {
                continue;
            }
            let Some(oauth) = &connection.oauth_application else {
                errors.push(format!(
                    "OAuth Connection '{}' must declare credential variable identities",
                    connection.key
                ));
                continue;
            };
            for key in
                std::iter::once(&oauth.credentials_variable).chain(oauth.region_variables.values())
            {
                let declared = self
                    .configuration_variables
                    .iter()
                    .find(|variable| variable.key == *key);
                let allowed_owner = key.split(':').next() == connection.key.split(':').next();
                if !allowed_owner
                    || !declared.is_some_and(|variable| {
                        variable.protection == crate::ConfigurationProtection::Secret
                            && variable.value_type == crate::ConfigurationValueType::Json
                            && variable.scope_policy
                                == crate::ConfigurationScopePolicy::ScopeOrPlatform
                    })
                {
                    errors.push(format!("OAuth Connection '{}' requires an owned secret JSON scope_or_platform variable '{}'", connection.key, key));
                }
            }
            for region in oauth.region_variables.keys() {
                if region.is_empty()
                    || region.len() > 24
                    || !region.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
                {
                    errors.push(format!(
                        "OAuth Connection '{}' has an invalid region key",
                        connection.key
                    ));
                }
            }
        }

        // A backend descriptor is validated again when packaged and installed.
        // The manifest owner is checked against the complete catalogue there.
        for entity in &self.entities {
            validate_field_lifecycle(
                &format!("entity '{}'", entity.key),
                &entity.fields,
                &entity.removed_fields,
                &mut errors,
            );
            validate_field_defaults(
                &format!("entity '{}'", entity.key),
                &entity.fields,
                &mut errors,
            );
            validate_field_migrations(
                &format!("entity '{}'", entity.key),
                entity.schema_version,
                &entity.fields,
                &mut errors,
            );
            validate_entity_ref_fields(
                &format!("entity '{}'", entity.key),
                &entity.fields,
                &mut errors,
            );
        }
        for event in &self.events {
            if let Some(opt_in) = &event.activity {
                if let Err(reason) = opt_in.validate() {
                    errors.push(format!(
                        "event '{}' has invalid Activity opt-in: {reason}",
                        event.key
                    ));
                }
                if event.access.visibility != crate::ExtensionVisibility::Public {
                    errors.push(format!(
                        "event '{}' Activity opt-in requires public event visibility in v1",
                        event.key
                    ));
                }
                // Ensure the event's executable payload contract requires the
                // declared array. The host then validates every element as an
                // exact typed ActivitySubject before writing any projection.
                let subjects_array = event
                    .payload_schema
                    .get("properties")
                    .and_then(|properties| properties.get(&opt_in.subjects_field))
                    .and_then(|subject_schema| subject_schema.get("type"))
                    .and_then(serde_json::Value::as_str)
                    == Some("array");
                let subjects_required = event
                    .payload_schema
                    .get("required")
                    .and_then(serde_json::Value::as_array)
                    .is_some_and(|keys| {
                        keys.iter()
                            .any(|key| key.as_str() == Some(opt_in.subjects_field.as_str()))
                    });
                if !subjects_array || !subjects_required {
                    errors.push(format!("event '{}' Activity opt-in must declare required array payload property '{}'", event.key, opt_in.subjects_field));
                }
                if let Err(reason) =
                    crate::validate_presentation(&event.title, event.title_key.as_deref())
                {
                    errors.push(format!(
                        "event '{}' invalid Activity presentation: {reason}",
                        event.key
                    ));
                }
                if event.contract_fingerprint != event.generated_contract_fingerprint() {
                    errors.push(format!(
                        "event '{}' Activity opt-in has a stale contract fingerprint",
                        event.key
                    ));
                }
            }
        }
        for augmentation in &self.entity_augmentations {
            if augmentation.fields.iter().any(|field| field.creation_default.is_some()) {
                errors.push(format!("entity augmentation '{}' does not support creation defaults", augmentation.key));
            }
            if augmentation
                .fields
                .iter()
                .any(|field| field.migration.is_some())
            {
                errors.push(format!(
                    "entity augmentation '{}' does not support field backfills",
                    augmentation.key
                ));
            }
            validate_field_lifecycle(
                &format!("entity augmentation '{}'", augmentation.key),
                &augmentation.fields,
                &augmentation.removed_fields,
                &mut errors,
            );
            validate_entity_ref_fields(
                &format!("entity augmentation '{}'", augmentation.key),
                &augmentation.fields,
                &mut errors,
            );
        }

        for (kind, callables) in [
            ("command", &self.commands),
            ("query", &self.queries),
            ("job", &self.jobs),
        ] {
            for callable in callables {
                if let Some(contract) = &callable.contract {
                    errors.extend(
                        contract.validation_errors(&format!("{kind} '{}'.contract", callable.key)),
                    );
                }
            }
        }

        for hook in &self.operation_hooks {
            errors.extend(
                hook.target
                    .validation_errors(&format!("operation hook '{}'.target", hook.key)),
            );
        }

        for point in &self.provider_points {
            errors.extend(
                point
                    .contract
                    .validation_errors(&format!("provider point '{}'.contract", point.key)),
            );
        }
        for contribution in &self.provider_contributions {
            errors.extend(contribution.target.validation_errors(&format!(
                "provider contribution '{}'.target",
                contribution.key
            )));
            errors.extend(contribution.contract.validation_errors(&format!(
                "provider contribution '{}'.contract",
                contribution.key
            )));
        }

        let mut custom_identities = std::collections::HashSet::new();
        for operation in &self.custom_operations {
            let surface = operation.surface.trim();
            let key = operation.operation.trim();
            if surface.is_empty() || key.is_empty() {
                errors.push("custom backend surface and operation cannot be empty".to_string());
            }
            if !custom_identities.insert((surface.to_string(), key.to_string())) {
                errors.push(format!(
                    "duplicate custom backend operation '{}:{}'",
                    surface, key
                ));
            }
        }

        errors
    }

    /// Validates whether `self` can safely replace `previous` without an
    /// operator-supplied data migration. Additive nullable fields are safe.
    /// Field removal must be explicit and freezes storage. Field rename must
    /// preserve the original identity through `renameFrom`.
    pub fn upgrade_errors_from(&self, previous: &Self) -> Vec<String> {
        // Rebuilding/revalidating the exact same immutable contract is not an
        // upgrade. Transition markers remain valid for the lifetime of the
        // release that introduced them.
        if self == previous {
            return Vec::new();
        }
        let mut errors = Vec::new();

        compare_entity_contracts(previous, self, &mut errors);
        compare_augmentation_contracts(previous, self, &mut errors);
        compare_provider_contracts(previous, self, &mut errors);
        compare_callable_contracts(previous, self, &mut errors);
        compare_workflow_node_contracts(previous, self, &mut errors);
        compare_configuration_variables(previous, self, &mut errors);

        errors
    }

    /// Resolves HTTP route.
    pub fn resolve_http_route(
        &self,
        method: &str,
        path: &str,
    ) -> Result<BackendRouteResolution<'_>, String> {
        let method = normalize_plugin_http_method(method)?;
        let mut matched = Vec::new();
        let mut allowed = Vec::new();

        for route in &self.routes {
            let route_method = normalize_plugin_http_method(&route.method)?;
            let pattern = PluginRoutePattern::parse(&route.path)?;
            let Some(route_match) = pattern.match_path(path) else {
                continue;
            };

            if route_method == method {
                matched.push((route_match.score, route));
            } else {
                allowed.push(route_method);
            }
        }

        matched.sort_by_key(|candidate| std::cmp::Reverse(candidate.0));
        if let Some((_, route)) = matched.first() {
            return Ok(BackendRouteResolution::Matched(route));
        }

        if allowed.is_empty() {
            Ok(BackendRouteResolution::NotFound)
        } else {
            allowed.sort();
            allowed.dedup();
            Ok(BackendRouteResolution::MethodNotAllowed { allowed })
        }
    }
}

impl Default for PluginBackendDescriptor {
    fn default() -> Self {
        Self {
            descriptor_version: PLUGIN_DESCRIPTOR_VERSION,
            invocation_abi_version: PLUGIN_INVOCATION_ABI_VERSION,
            host_call_abi_version: PLUGIN_HOST_CALL_ABI_VERSION,
            protocol_version: PLUGIN_PROTOCOL_VERSION.to_string(),
            entities: Vec::new(),
            entity_augmentations: Vec::new(),
            routes: Vec::new(),
            commands: Vec::new(),
            queries: Vec::new(),
            provider_points: Vec::new(),
            provider_contributions: Vec::new(),
            events: Vec::new(),
            subscriptions: Vec::new(),
            operation_hooks: Vec::new(),
            jobs: Vec::new(),
            custom_operations: Vec::new(),
            connection_types: Vec::new(),
            configuration_variables: Vec::new(),
            workflow_nodes: Vec::new(),
            validation_errors: Vec::new(),
        }
    }
}

fn compare_configuration_variables(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    for old in &previous.configuration_variables {
        let Some(new) = candidate
            .configuration_variables
            .iter()
            .find(|definition| definition.key == old.key)
        else {
            continue;
        };
        if old.protection != new.protection {
            errors.push(format!(
                "configuration variable '{}' cannot change protection without an explicit migration",
                old.key,
            ));
        }
        if old.scope_policy != new.scope_policy {
            errors.push(format!(
                "configuration variable '{}' cannot change scopePolicy without an explicit migration",
                old.key,
            ));
        }
        if old.value_type != new.value_type {
            errors.push(format!(
                "configuration variable '{}' cannot change valueType without an explicit migration",
                old.key,
            ));
        }
    }
}

fn compare_workflow_node_contracts(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    use std::collections::BTreeMap;
    let current = candidate
        .workflow_nodes
        .iter()
        .map(|node| (node.node_type.as_str(), node))
        .collect::<BTreeMap<_, _>>();
    for old in &previous.workflow_nodes {
        let Some(new) = current.get(old.node_type.as_str()) else {
            errors.push(format!("workflow node '{}' was removed", old.node_type));
            continue;
        };
        if old.contract_fingerprint != new.contract_fingerprint
            && old.contract_version == new.contract_version
        {
            errors.push(format!(
                "workflow node '{}' contract changed without increasing contractVersion from {}",
                old.node_type, old.contract_version
            ));
        }
        if new.contract_version < old.contract_version {
            errors.push(format!(
                "workflow node '{}' contractVersion regressed from {} to {}",
                old.node_type, old.contract_version, new.contract_version
            ));
        }
    }
}

fn compare_callable_contracts(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    compare_callables("command", &previous.commands, &candidate.commands, errors);
    compare_callables("query", &previous.queries, &candidate.queries, errors);
    compare_callables("job", &previous.jobs, &candidate.jobs, errors);

    let current_routes = candidate
        .routes
        .iter()
        .map(|route| {
            (
                (route.method.to_ascii_uppercase(), route.path.as_str()),
                route,
            )
        })
        .collect::<std::collections::HashMap<_, _>>();
    for old in &previous.routes {
        let identity = (old.method.to_ascii_uppercase(), old.path.as_str());
        let Some(new) = current_routes.get(&identity).copied() else {
            errors.push(format!("route '{} {}' was removed", old.method, old.path));
            continue;
        };
        compare_access_policy(
            &format!("route '{} {}'", old.method, old.path),
            &old.access,
            &new.access,
            errors,
        );
    }

    let current_events = candidate
        .events
        .iter()
        .map(|event| (event.key.as_str(), event))
        .collect::<std::collections::HashMap<_, _>>();
    for old in &previous.events {
        let Some(new) = current_events.get(old.key.as_str()).copied() else {
            errors.push(format!("event '{}' was removed", old.key));
            continue;
        };
        compare_access_policy(
            &format!("event '{}'", old.key),
            &old.access,
            &new.access,
            errors,
        );
        if old.workflow.triggerable && !new.workflow.triggerable {
            errors.push(format!(
                "event '{}' removed its workflow-triggerable contract",
                old.key
            ));
        }
        if old.workflow.publishable && !new.workflow.publishable {
            errors.push(format!(
                "event '{}' removed its workflow-publishable contract",
                old.key
            ));
        }
        if (old.workflow.triggerable || old.workflow.publishable)
            && old.contract_fingerprint != new.contract_fingerprint
            && old.contract_version == new.contract_version
        {
            errors.push(format!(
                "workflow-visible event '{}' contract changed without increasing contractVersion from {}",
                old.key, old.contract_version
            ));
        }
        if new.contract_version < old.contract_version {
            errors.push(format!(
                "event '{}' contractVersion regressed from {} to {}",
                old.key, old.contract_version, new.contract_version
            ));
        }
    }

    let current_custom = candidate
        .custom_operations
        .iter()
        .map(|operation| {
            (
                (operation.surface.as_str(), operation.operation.as_str()),
                operation,
            )
        })
        .collect::<std::collections::HashMap<_, _>>();
    for old in &previous.custom_operations {
        let identity = (old.surface.as_str(), old.operation.as_str());
        let Some(new) = current_custom.get(&identity).copied() else {
            errors.push(format!(
                "custom backend operation '{}:{}' was removed",
                old.surface, old.operation
            ));
            continue;
        };
        compare_access_policy(
            &format!(
                "custom backend operation '{}:{}'",
                old.surface, old.operation
            ),
            &old.access,
            &new.access,
            errors,
        );
    }

    compare_contribution_consumers(previous, candidate, errors);
}

fn compare_callables(
    label: &str,
    previous: &[BackendCallableDescriptor],
    candidate: &[BackendCallableDescriptor],
    errors: &mut Vec<String>,
) {
    let current = candidate
        .iter()
        .map(|callable| (callable.key.as_str(), callable))
        .collect::<std::collections::HashMap<_, _>>();
    for old in previous {
        let Some(new) = current.get(old.key.as_str()).copied() else {
            errors.push(format!("{label} '{}' was removed", old.key));
            continue;
        };
        compare_access_policy(
            &format!("{label} '{}'", old.key),
            &old.access,
            &new.access,
            errors,
        );
        compare_optional_backend_contract(
            &format!("{label} '{}'", old.key),
            old.contract.as_ref(),
            new.contract.as_ref(),
            errors,
        );
    }
}

fn compare_optional_backend_contract(
    label: &str,
    previous: Option<&BackendContractDefinition>,
    candidate: Option<&BackendContractDefinition>,
    errors: &mut Vec<String>,
) {
    match (previous, candidate) {
        (None, _) => {}
        (Some(_), None) => errors.push(format!("{label} removed its public operation contract")),
        (Some(old), Some(new)) => {
            if old.id.trim() != new.id.trim() {
                errors.push(format!(
                    "{label} changed contract id from '{}' to '{}'; declare a new operation identity instead",
                    old.id, new.id
                ));
            }
            if let (Ok(old_version), Ok(new_version)) = (
                Version::parse(old.version.trim()),
                Version::parse(new.version.trim()),
            ) {
                if new_version < old_version {
                    errors.push(format!(
                        "{label} contract version decreased from '{}' to '{}'",
                        old_version, new_version
                    ));
                }
            }
        }
    }
}

fn compare_access_policy(
    label: &str,
    previous: &AccessPolicy,
    candidate: &AccessPolicy,
    errors: &mut Vec<String>,
) {
    if previous != candidate {
        errors.push(format!("{label} changed its access policy"));
    }
}

fn compare_contribution_consumers(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    compare_stable_descriptors(
        "provider contribution",
        &previous.provider_contributions,
        &candidate.provider_contributions,
        |value| &value.key,
        errors,
    );
    compare_stable_descriptors(
        "event subscription",
        &previous.subscriptions,
        &candidate.subscriptions,
        |value| &value.key,
        errors,
    );
    compare_stable_descriptors(
        "operation hook",
        &previous.operation_hooks,
        &candidate.operation_hooks,
        |value| &value.key,
        errors,
    );
}

fn compare_stable_descriptors<T: PartialEq>(
    label: &str,
    previous: &[T],
    candidate: &[T],
    key: impl Fn(&T) -> &String,
    errors: &mut Vec<String>,
) {
    let current = candidate
        .iter()
        .map(|value| (key(value).as_str(), value))
        .collect::<std::collections::HashMap<_, _>>();
    for old in previous {
        let old_key = key(old);
        match current.get(old_key.as_str()) {
            None => errors.push(format!("{label} '{}' was removed", old_key)),
            Some(new) if *new != old => {
                errors.push(format!("{label} '{}' changed its contract", old_key))
            }
            Some(_) => {}
        }
    }
}

fn validate_field_lifecycle(
    owner: &str,
    fields: &[EntityFieldDescriptor],
    removed_fields: &[EntityRemovedFieldDescriptor],
    errors: &mut Vec<String>,
) {
    let mut current_names = std::collections::HashSet::new();
    let mut rename_sources = std::collections::HashSet::new();

    for field in fields {
        let name = field.name.trim();
        if name.is_empty() {
            errors.push(format!("{owner} contains an empty field name"));
            continue;
        }
        if !current_names.insert(name.to_string()) {
            errors.push(format!("{owner} contains duplicate field name '{name}'"));
        }

        if let Some(rename_from) = field.rename_from.as_deref() {
            let rename_from = rename_from.trim();
            if rename_from.is_empty() {
                errors.push(format!("{owner} field '{name}' has an empty renameFrom"));
            } else if rename_from == name {
                errors.push(format!(
                    "{owner} field '{name}' cannot rename from its current name"
                ));
            } else if !rename_sources.insert(rename_from.to_string()) {
                errors.push(format!(
                    "{owner} renames more than one field from '{rename_from}'"
                ));
            }
        }
    }

    for rename_source in &rename_sources {
        if current_names.contains(rename_source) {
            errors.push(format!(
                "{owner} renameFrom='{rename_source}' still exists as an active field; a rename must replace the old name rather than duplicate it"
            ));
        }
    }

    let mut removed = std::collections::HashSet::new();
    for field in removed_fields {
        let name = field.name.trim();
        if name.is_empty() {
            errors.push(format!("{owner} contains an empty removed field name"));
            continue;
        }
        if !removed.insert(name.to_string()) {
            errors.push(format!(
                "{owner} declares removed field '{name}' more than once"
            ));
        }
        if current_names.contains(name) || rename_sources.contains(name) {
            errors.push(format!(
                "{owner} field '{name}' cannot be both removed and active/renamed"
            ));
        }
    }
}

fn ordinary_required_scalar_field(field: &EntityFieldDescriptor) -> bool {
    !field.id
        && !field.nullable
        && field.entity_ref.is_none()
        && field.access == EntityFieldAccess::default()
        && matches!(
            field.kind,
            EntityFieldKind::String | EntityFieldKind::Integer | EntityFieldKind::Boolean
        )
}

fn validate_scalar_constant(
    label: &str,
    kind: EntityFieldKind,
    value: &EntityMigrationValue,
    errors: &mut Vec<String>,
) {
    if !matches!(
        (kind, value),
        (EntityFieldKind::String, EntityMigrationValue::String(_))
            | (EntityFieldKind::Integer, EntityMigrationValue::Integer(_))
            | (EntityFieldKind::Boolean, EntityMigrationValue::Boolean(_))
    ) {
        errors.push(format!("{label} constant does not match the field kind"));
    }
    if matches!(value, EntityMigrationValue::String(value) if value.len() > 65_536 || value.contains('\0')) {
        errors.push(format!("{label} string must be at most 65536 bytes and contain no NUL characters"));
    }
}

fn validate_field_defaults(
    owner: &str,
    fields: &[EntityFieldDescriptor],
    errors: &mut Vec<String>,
) {
    for field in fields {
        let Some(default) = &field.creation_default else { continue };
        let label = format!("{owner} field '{}' creation default", field.name);
        if !ordinary_required_scalar_field(field) {
            errors.push(format!("{label} requires a required normal scalar field"));
            continue;
        }
        match default {
            EntityFieldDefault::Constant { value } => {
                validate_scalar_constant(&label, field.kind, value, errors);
            }
            EntityFieldDefault::Copy { field: source } => {
                if source == &field.name || !fields.iter().any(|candidate| {
                    candidate.name == *source
                        && ordinary_required_scalar_field(candidate)
                        && candidate.kind == field.kind
                        && candidate.creation_default.is_none()
                }) {
                    errors.push(format!("{label} source '{source}' must be another required normal field of the same kind without a creation default"));
                }
            }
        }
    }
}

fn validate_field_migrations(
    owner: &str,
    schema_version: u32,
    fields: &[EntityFieldDescriptor],
    errors: &mut Vec<String>,
) {
    for field in fields {
        let Some(migration) = &field.migration else {
            continue;
        };
        let label = format!("{owner} field '{}' migration", field.name);
        if schema_version < 2 || !ordinary_required_scalar_field(field) || field.rename_from.is_some() {
            errors.push(format!("{label} requires schema version 2 or later and a required normal scalar field without a rename"));
            continue;
        }
        match migration {
            EntityFieldMigration::Constant { value } => {
                validate_scalar_constant(&label, field.kind, value, errors);
            }
            EntityFieldMigration::Copy { field: source } => {
                if source == &field.name
                    || !fields.iter().any(|candidate| {
                        candidate.name == *source
                            && ordinary_required_scalar_field(candidate)
                            && candidate.kind == field.kind
                            && candidate.rename_from.is_none()
                            && candidate.migration.is_none()
                    })
                {
                    errors.push(format!("{label} source '{source}' must be another required normal field of the same kind without a rename or backfill"));
                }
            }
        }
    }
}

fn validate_field_migration_transition(
    previous: &EntityDescriptor,
    candidate: &EntityDescriptor,
    errors: &mut Vec<String>,
) {
    for field in &candidate.fields {
        let Some(migration) = &field.migration else {
            continue;
        };
        let old = previous.field(&field.name);
        if candidate.schema_version == previous.schema_version
            && old.is_some_and(|old| old == field)
        {
            continue;
        }
        let label = format!("entity '{}' field '{}' migration", candidate.key, field.name);
        if previous.schema_version.checked_add(1) != Some(candidate.schema_version)
            || old.is_some_and(|old| !old.nullable || old.access != EntityFieldAccess::default())
        {
            errors.push(format!("{label} must introduce a required field or tighten nullability of an unrestricted field in the next schema version"));
        }
        if let EntityFieldMigration::Copy { field: source } = migration {
            if !previous.field(source).is_some_and(|old| {
                ordinary_required_scalar_field(old) && old.kind == field.kind
            }) {
                errors.push(format!("{label} source '{source}' must be a required normal field of the same kind in the previous schema"));
            }
        }
    }
}

fn compare_entity_contracts(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    let current = candidate
        .entities
        .iter()
        .map(|entity| (entity.key.as_str(), entity))
        .collect::<std::collections::HashMap<_, _>>();

    for old in &previous.entities {
        let Some(new) = current.get(old.key.as_str()).copied() else {
            errors.push(format!(
                "entity '{}' was removed; entity ownership/data removal requires an explicit Plugmatica operator migration",
                old.key
            ));
            continue;
        };
        validate_field_defaults(&format!("entity '{}'", new.key), &new.fields, errors);
        validate_field_migrations(
            &format!("entity '{}'", new.key),
            new.schema_version,
            &new.fields,
            errors,
        );
        validate_field_migration_transition(old, new, errors);
        compare_owned_fields(
            &format!("entity '{}'", old.key),
            old.schema_version,
            &old.fields,
            new.schema_version,
            &new.fields,
            &new.removed_fields,
            errors,
        );
        compare_access_policy(
            &format!("entity '{}'", old.key),
            &old.access,
            &new.access,
            errors,
        );
        if old.operation_access != new.operation_access {
            errors.push(format!(
                "entity '{}' changed one or more operation access policies",
                old.key
            ));
        }
    }
}

fn compare_augmentation_contracts(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    let current = candidate
        .entity_augmentations
        .iter()
        .map(|augmentation| (augmentation.key.as_str(), augmentation))
        .collect::<std::collections::HashMap<_, _>>();

    for old in &previous.entity_augmentations {
        let Some(new) = current.get(old.key.as_str()).copied() else {
            errors.push(format!(
                "entity augmentation '{}' was removed; augmentation-owned data must be retained or migrated explicitly",
                old.key
            ));
            continue;
        };
        if new.fields.iter().any(|field| field.creation_default.is_some()) {
            errors.push(format!("entity augmentation '{}' does not support creation defaults", new.key));
        }
        if new.fields.iter().any(|field| field.migration.is_some()) {
            errors.push(format!("entity augmentation '{}' does not support field backfills", new.key));
        }
        if old.target != new.target {
            errors.push(format!(
                "entity augmentation '{}' changed target; ownership transfer is not supported automatically",
                old.key
            ));
        }
        compare_owned_fields(
            &format!("entity augmentation '{}'", old.key),
            old.schema_version,
            &old.fields,
            new.schema_version,
            &new.fields,
            &new.removed_fields,
            errors,
        );
    }
}

fn compare_provider_contracts(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    let current = candidate
        .provider_points
        .iter()
        .map(|point| (point.key.as_str(), point))
        .collect::<std::collections::HashMap<_, _>>();

    for old in &previous.provider_points {
        let Some(new) = current.get(old.key.as_str()).copied() else {
            errors.push(format!(
                "provider point '{}' was removed; dependent plugins require an explicit compatibility/migration decision",
                old.key
            ));
            continue;
        };

        if old.contract.id.trim() != new.contract.id.trim() {
            errors.push(format!(
                "provider point '{}' changed contract id from '{}' to '{}'; declare a new provider point instead",
                old.key, old.contract.id, new.contract.id
            ));
        }
        if let (Ok(old_version), Ok(new_version)) = (
            Version::parse(old.contract.version.trim()),
            Version::parse(new.contract.version.trim()),
        ) {
            if new_version < old_version {
                errors.push(format!(
                    "provider point '{}' contract version decreased from '{}' to '{}'",
                    old.key, old_version, new_version
                ));
            }
        }
        if old.multiple != new.multiple {
            errors.push(format!(
                "provider point '{}' changed cardinality from multiple={} to multiple={}; declare a new provider point or provide an operator migration",
                old.key, old.multiple, new.multiple
            ));
        }
        compare_access_policy(
            &format!("provider point '{}'", old.key),
            &old.access,
            &new.access,
            errors,
        );
    }
}

fn validate_backend_contract_id(value: &str, label: &str) -> Vec<String> {
    let value = value.trim();
    if value.is_empty() {
        return vec![format!("{label} cannot be empty")];
    }
    if value.len() > 128 {
        return vec![format!("{label} is too long")];
    }
    if !value
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_'))
        || !value
            .chars()
            .next()
            .is_some_and(|character| character.is_ascii_alphanumeric())
    {
        return vec![format!(
            "{label} must start with an ASCII letter or digit and use only ASCII letters, digits, dots, hyphens, or underscores"
        )];
    }
    Vec::new()
}

fn compare_owned_fields(
    owner: &str,
    previous_schema: u32,
    previous_fields: &[EntityFieldDescriptor],
    candidate_schema: u32,
    candidate_fields: &[EntityFieldDescriptor],
    candidate_removed: &[EntityRemovedFieldDescriptor],
    errors: &mut Vec<String>,
) {
    if candidate_schema < previous_schema {
        errors.push(format!(
            "{owner} schemaVersion cannot decrease from {previous_schema} to {candidate_schema}"
        ));
    }

    // let old_by_name = previous_fields
    //     .iter()
    //     .map(|field| (field.name.as_str(), field))
    //     .collect::<std::collections::HashMap<_, _>>();
    let new_by_name = candidate_fields
        .iter()
        .map(|field| (field.name.as_str(), field))
        .collect::<std::collections::HashMap<_, _>>();
    let renamed_from = candidate_fields
        .iter()
        .filter_map(|field| field.rename_from.as_deref().map(|from| (from, field)))
        .collect::<std::collections::HashMap<_, _>>();
    let removed = candidate_removed
        .iter()
        .map(|field| field.name.as_str())
        .collect::<std::collections::HashSet<_>>();

    let mut consumed_new_names = std::collections::HashSet::<&str>::new();
    let mut consumed_removed = std::collections::HashSet::<&str>::new();
    let mut changed = false;

    for old in previous_fields {
        let candidate = if let Some(same_name) = new_by_name.get(old.name.as_str()).copied() {
            if same_name.rename_from.is_some() {
                errors.push(format!(
                    "{owner} field '{}' still has the same name; plugin_rename is only declared on the schema version that changes the name",
                    old.name
                ));
            }
            consumed_new_names.insert(same_name.name.as_str());
            Some(same_name)
        } else if let Some(renamed) = renamed_from.get(old.name.as_str()).copied() {
            changed = true;
            consumed_new_names.insert(renamed.name.as_str());
            Some(renamed)
        } else {
            None
        };

        let Some(new) = candidate else {
            changed = true;
            if old.id {
                errors.push(format!(
                    "{owner} removed/replaced id field '{}'; entity identity cannot be migrated automatically",
                    old.name
                ));
            } else if removed.contains(old.name.as_str()) {
                consumed_removed.insert(old.name.as_str());
            } else {
                errors.push(format!(
                    "{owner} removed field '{}' without declaring removed_field='{}'. Mark the first removal explicitly so persisted data is frozen rather than dropped",
                    old.name, old.name
                ));
            }
            continue;
        };

        if old.kind != new.kind {
            errors.push(format!(
                "{owner} field '{}' changes type from {:?} to {:?}; provide an operator/plugin-owned data migration instead",
                old.name, old.kind, new.kind
            ));
        }
        if old.entity_ref != new.entity_ref {
            errors.push(format!(
                "{owner} field '{}' changes its EntityRef target from {:?} to {:?}; provide an explicit relationship migration instead",
                old.name, old.entity_ref, new.entity_ref
            ));
        }
        if old.id != new.id {
            errors.push(format!(
                "{owner} field '{}' changes id semantics; this is not an automatic schema evolution",
                old.name
            ));
        }
        if old.nullable && !new.nullable && new.migration.is_none() {
            errors.push(format!(
                "{owner} field '{}' changes from nullable to required; defaults/data migration are required",
                old.name
            ));
        }
        if old.access.sensitivity != new.access.sensitivity {
            errors.push(format!(
                "{owner} field '{}' changes sensitivity from {:?} to {:?}; explicit migration/security review is required",
                old.name, old.access.sensitivity, new.access.sensitivity
            ));
        }
        if old.indexed != new.indexed {
            changed = true;
        }
        if old.nullable != new.nullable
            || old.kind != new.kind
            || old.entity_ref != new.entity_ref
            || old.access != new.access
            || old.creation_default != new.creation_default
        {
            changed = true;
        }
    }

    for field in candidate_fields {
        if consumed_new_names.contains(field.name.as_str()) {
            continue;
        }
        changed = true;
        if field.rename_from.is_some() {
            errors.push(format!(
                "{owner} field '{}' declares renameFrom='{}', but that source field is not present in the previous contract",
                field.name,
                field.rename_from.as_deref().unwrap_or_default()
            ));
        }
        if !field.nullable && !field.id && field.migration.is_none() {
            errors.push(format!(
                "{owner} adds required field '{}'; new fields must be nullable until a default/data migration mechanism is supplied",
                field.name
            ));
        }
    }

    for removed_field in candidate_removed {
        if !consumed_removed.contains(removed_field.name.as_str()) {
            errors.push(format!(
                "{owner} declares removed_field='{}', but that field is not active in the previous contract. removed_field is a one-release transition marker and should be removed after retirement",
                removed_field.name
            ));
        }
    }

    if changed && candidate_schema <= previous_schema {
        errors.push(format!(
            "{owner} field contract changed but schemaVersion did not increase (current {previous_schema}, candidate {candidate_schema})"
        ));
    }
}

fn validate_entity_ref_fields(
    owner: &str,
    fields: &[EntityFieldDescriptor],
    errors: &mut Vec<String>,
) {
    for field in fields {
        match (field.kind, field.entity_ref.as_ref()) {
            (EntityFieldKind::EntityRef, Some(target)) => {
                if let Err(error) = target.validate() {
                    errors.push(format!(
                        "{owner} field '{}' has invalid EntityRef target: {error}",
                        field.name
                    ));
                }
            }
            (EntityFieldKind::EntityRef, None) => errors.push(format!(
                "{owner} field '{}' is EntityRef and must declare target metadata",
                field.name
            )),
            (_, Some(_)) => errors.push(format!(
                "{owner} field '{}' declares EntityRef target metadata but is not EntityRef",
                field.name
            )),
            (_, None) => {}
        }
    }
}

fn default_true() -> bool {
    true
}

#[cfg(test)]
#[path = "../tests/unit/backend.rs"]
mod tests;
