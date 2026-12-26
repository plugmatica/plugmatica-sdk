use crate::operation::RegisteredValueHandler;
use crate::route::Route;
use crate::TypedOperation;
use crate::{
    Error, Method, PluginContext, PluginEntity, PluginEntityAugmentation, Request, Response, Result,
};
use plugmatica_protocol::{
    AccessPolicy, BackendCallableDescriptor, BackendContractDefinition, BackendContractRequirement,
    BackendCustomOperationDescriptor, BackendEventDescriptor, BackendEventTarget,
    BackendOperationPhase, BackendOperationTarget, BackendSurface, ConfigurationVariableDescriptor,
    ConnectionTypeDescriptor, EntityAugmentationDescriptor, EventEnvelope,
    EventSubscriptionDescriptor, ExtensionVisibility, FieldSensitivity, GuestInvocation,
    GuestInvocationRequest, GuestInvocationResponse, GuestInvocationValue, OperationHookDescriptor,
    OperationHookResponse, OperationInvocation, PluginBackendDescriptor,
    ProviderContributionDescriptor, ProviderPointDescriptor, ProviderTarget, WorkflowEventPolicy,
    WorkflowNodeDescriptor, WorkflowNodeExecutor, WorkflowNodeKind, WorkflowNodeSummaryDescriptor,
    WorkflowResourceBindingDescriptor,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

// Concrete registration implementation remains owned by PluginRegistry.
mod http_registration;
mod operation_registration;

/// Type alias for value handler.
pub type ValueHandler = fn(PluginContext, Value) -> Result<Value>;
/// Type alias for event handler.
pub type EventHandler = fn(PluginContext, EventEnvelope) -> Result<()>;
/// Type alias for operation hook handler.
pub type OperationHookHandler =
    fn(PluginContext, OperationInvocation) -> Result<OperationHookResponse>;

#[derive(Clone)]
struct ValueRegistration {
    descriptor: BackendCallableDescriptor,
    handler: RegisteredValueHandler,
}

#[derive(Clone)]
struct CustomRegistration {
    descriptor: BackendCustomOperationDescriptor,
    handler: ValueHandler,
}

#[derive(Clone)]
struct EventRegistration {
    descriptor: EventSubscriptionDescriptor,
    handler: EventHandler,
}

#[derive(Clone)]
struct HookRegistration {
    descriptor: OperationHookDescriptor,
    handler: OperationHookHandler,
}

#[derive(Clone)]
struct ProviderRegistration {
    descriptor: ProviderContributionDescriptor,
    handler: RegisteredValueHandler,
}

/// Builder for one source-less workflow action contributed by a backend plugin.
///
/// The backing command or job remains the only business-logic implementation.
/// This builder owns the authoring, validation, execution-policy and lifecycle
/// contract projected into the installed plugin manifest.
#[derive(Clone, Debug)]
pub struct WorkflowAction {
    descriptor: WorkflowNodeDescriptor,
}

impl WorkflowAction {
    /// Creates a command-backed action with conservative execution defaults.
    ///
    /// Actions are at-most-once unless the developer explicitly declares
    /// idempotency and a bounded retry policy.
    pub fn command(
        node_type: impl Into<String>,
        title: impl Into<String>,
        command: impl Into<String>,
        input_schema: Value,
        output_schema: Value,
    ) -> Self {
        Self::new(
            node_type,
            title,
            WorkflowNodeExecutor::Command {
                command: command.into(),
            },
            input_schema,
            output_schema,
        )
    }

    /// Creates a job-backed action with conservative execution defaults.
    pub fn job(
        node_type: impl Into<String>,
        title: impl Into<String>,
        job: impl Into<String>,
        input_schema: Value,
        output_schema: Value,
    ) -> Self {
        Self::new(
            node_type,
            title,
            WorkflowNodeExecutor::Job { job: job.into() },
            input_schema,
            output_schema,
        )
    }

    fn new(
        node_type: impl Into<String>,
        title: impl Into<String>,
        executor: WorkflowNodeExecutor,
        input_schema: Value,
        output_schema: Value,
    ) -> Self {
        fn workflow_input_defaults_schema(input_schema: &Value) -> Value {
            fn sensitive(value: &Value) -> bool {
                value.get("writeOnly").and_then(Value::as_bool) == Some(true)
                    || value.get("x-sensitive").and_then(Value::as_bool) == Some(true)
                    || value.get("x-plugmatica-sensitive").and_then(Value::as_bool) == Some(true)
            }

            fn partialize(value: &mut Value) -> bool {
                if sensitive(value) {
                    return true;
                }
                let Some(object) = value.as_object_mut() else {
                    return false;
                };
                object.remove("required");
                if let Some(properties) =
                    object.get_mut("properties").and_then(Value::as_object_mut)
                {
                    properties.retain(|_, child| !partialize(child));
                }
                if let Some(items) = object.get_mut("items") {
                    if partialize(items) {
                        return true;
                    }
                }
                false
            }

            let mut schema = input_schema.clone();
            if partialize(&mut schema) || !schema.is_object() {
                schema = serde_json::json!({"type":"object"});
            }
            schema["x-plugmatica-input-defaults"] = Value::Bool(true);
            schema
        }

        Self {
            descriptor: WorkflowNodeDescriptor {
                node_type: node_type.into(),
                title: title.into(),
                title_key: None,
                description: String::new(),
                description_key: None,
                category: "Actions".into(),
                category_key: None,
                icon: None,
                kind: WorkflowNodeKind::Action,
                config_schema: workflow_input_defaults_schema(&input_schema),
                input_schema,
                output_schema,
                required_scopes: vec![],
                resource_bindings: vec![],
                executor: Some(executor),
                trigger: None,
                idempotency: plugmatica_protocol::WorkflowNodeIdempotency::AtMostOnce,
                retry_policy: plugmatica_protocol::WorkflowRetryPolicy {
                    max_attempts: 1,
                    initial_backoff_seconds: 1,
                    max_backoff_seconds: 1,
                },
                summary: None,
                contract_version: 1,
                contract_fingerprint: String::new(),
                deprecated: false,
                replacement: None,
            },
        }
    }

    /// Sets the owner-local i18n key for the action title.
    pub fn title_key(mut self, key: impl Into<String>) -> Self {
        self.descriptor.title_key = Some(key.into());
        self
    }

    /// Sets the longer source-less description shown in authoring surfaces.
    pub fn description(mut self, description: impl Into<String>) -> Self {
        self.descriptor.description = description.into();
        self
    }

    /// Sets the owner-local i18n key for the action description.
    pub fn description_key(mut self, key: impl Into<String>) -> Self {
        self.descriptor.description_key = Some(key.into());
        self
    }

    /// Sets the palette category shown in authoring surfaces.
    pub fn category(mut self, category: impl Into<String>) -> Self {
        self.descriptor.category = category.into();
        self
    }

    /// Sets the owner-local i18n key for the palette category.
    pub fn category_key(mut self, key: impl Into<String>) -> Self {
        self.descriptor.category_key = Some(key.into());
        self
    }

    /// Sets the UI Kit icon token shown in authoring surfaces.
    pub fn icon(mut self, icon: impl Into<String>) -> Self {
        self.descriptor.icon = Some(icon.into());
        self
    }

    /// Declares additional actor permissions required by the workflow action.
    ///
    /// The backing command/job permission is derived automatically when the
    /// action is registered and must not be duplicated here.
    pub fn required_scopes<I, S>(mut self, scopes: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.descriptor.required_scopes = scopes.into_iter().map(Into::into).collect();
        self
    }

    /// Adds one opaque managed-resource binding to the action configuration.
    pub fn resource_binding(mut self, binding: WorkflowResourceBindingDescriptor) -> Self {
        self.descriptor.resource_bindings.push(binding);
        self
    }

    /// Sets a bounded, declarative canvas summary projection.
    pub fn summary(mut self, summary: WorkflowNodeSummaryDescriptor) -> Self {
        self.descriptor.summary = Some(summary);
        self
    }

    /// Declares that the backing operation safely accepts the same idempotency key again.
    pub fn idempotent(mut self, retry_policy: plugmatica_protocol::WorkflowRetryPolicy) -> Self {
        self.descriptor.idempotency = plugmatica_protocol::WorkflowNodeIdempotency::Idempotent;
        self.descriptor.retry_policy = retry_policy;
        self
    }

    /// Advances the contributor-owned executable contract version.
    pub fn contract_version(mut self, version: u32) -> Self {
        self.descriptor.contract_version = version;
        self
    }

    /// Removes the action from new authoring and recommends a same-owner replacement.
    pub fn deprecated(mut self, replacement: impl Into<String>) -> Self {
        self.descriptor.deprecated = true;
        self.descriptor.replacement = Some(replacement.into());
        self
    }
}

/// The seven standard entity operations recognized by the host.
///
/// An operation is deliberately distinct from a route or command permission;
/// actor scopes and plugin capabilities remain separate host-side checks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(usize)]
pub enum EntityOperation {
    /// Create an entity.
    Create,
    /// Update an entity.
    Update,
    /// Delete an entity.
    Delete,
    /// Read one entity.
    Get,
    /// List entities.
    List,
    /// Import entities.
    Import,
    /// Export entities.
    Export,
}

impl EntityOperation {
    fn key(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
            Self::Delete => "delete",
            Self::Get => "get",
            Self::List => "list",
            Self::Import => "import",
            Self::Export => "export",
        }
    }

    const ALL: [Self; 7] = [
        Self::Create,
        Self::Update,
        Self::Delete,
        Self::Get,
        Self::List,
        Self::Import,
        Self::Export,
    ];
}

/// Complete, typed access declaration for a plugin-owned entity.
///
/// Each of the seven operations either has an explicit policy or deliberately
/// inherits the entity schema's access. Start with [`Self::internal`] to avoid
/// accidentally exposing an omitted operation. Use [`Self::inherit`] only
/// when all operations are already intended to inherit the schema policy.
/// Host enforcement of actor scopes, capabilities and visibility is unchanged.
#[derive(Clone, Debug)]
pub struct EntityAccessProfile {
    overrides: [Option<AccessPolicy>; 7],
}

impl EntityAccessProfile {
    /// Preserves the entity schema's default access for all seven operations.
    /// This intentionally inherits even when that schema access is public.
    pub fn inherit() -> Self {
        Self {
            overrides: std::array::from_fn(|_| None),
        }
    }

    /// Explicitly restricts all seven operations to the owner/runtime boundary.
    pub fn internal() -> Self {
        Self::all(AccessPolicy::internal())
    }

    /// Explicitly overrides the schema's policy for all seven operations.
    pub fn all(access: AccessPolicy) -> Self {
        Self {
            overrides: std::array::from_fn(|_| Some(access.clone())),
        }
    }

    /// Sets one operation without changing the other six.
    pub fn for_operation(mut self, operation: EntityOperation, access: AccessPolicy) -> Self {
        self.overrides[operation as usize] = Some(access);
        self
    }

    /// Sets get, list and export to the same policy.
    pub fn read(mut self, access: AccessPolicy) -> Self {
        for operation in [
            EntityOperation::Get,
            EntityOperation::List,
            EntityOperation::Export,
        ] {
            self.overrides[operation as usize] = Some(access.clone());
        }
        self
    }

    /// Sets create, update, delete and import to the same policy.
    pub fn write(mut self, access: AccessPolicy) -> Self {
        for operation in [
            EntityOperation::Create,
            EntityOperation::Update,
            EntityOperation::Delete,
            EntityOperation::Import,
        ] {
            self.overrides[operation as usize] = Some(access.clone());
        }
        self
    }
}

#[derive(Clone, Default)]
/// Public SDK type for plugin registry.
pub struct PluginRegistry {
    entities: BTreeMap<String, plugmatica_protocol::EntityDescriptor>,
    entity_augmentations: BTreeMap<String, EntityAugmentationDescriptor>,
    routes: Vec<Route>,
    commands: BTreeMap<String, ValueRegistration>,
    queries: BTreeMap<String, ValueRegistration>,
    provider_points: BTreeMap<String, ProviderPointDescriptor>,
    providers: BTreeMap<String, ProviderRegistration>,
    events: BTreeMap<String, BackendEventDescriptor>,
    subscriptions: BTreeMap<String, EventRegistration>,
    hooks: BTreeMap<String, HookRegistration>,
    jobs: BTreeMap<String, ValueRegistration>,
    custom_operations: BTreeMap<(String, String), CustomRegistration>,
    workflow_nodes: BTreeMap<String, WorkflowNodeDescriptor>,
    connection_types: BTreeMap<String, ConnectionTypeDescriptor>,
    configuration_variables: BTreeMap<String, ConfigurationVariableDescriptor>,
    registration_errors: Vec<String>,
}

impl PluginRegistry {
    /// Creates a new value.
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers a typed entity. Standard create/update/delete/get/list
    /// operations and create/update/delete lifecycle events are exposed by the
    /// host automatically. No explicit hook/event enabling exists.
    pub fn entity<E: PluginEntity>(&mut self) -> &mut Self {
        let descriptor = E::descriptor();
        if descriptor.key.trim().is_empty() {
            self.registration_errors
                .push("plugin entity key cannot be empty".to_string());
            return self;
        }
        if self
            .entities
            .insert(descriptor.key.clone(), descriptor)
            .is_some()
        {
            self.registration_errors
                .push("duplicate plugin entity registration".to_string());
        }
        self
    }

    /// Registers a typed entity with its complete seven-operation access profile.
    ///
    /// This uses the same canonical entity registration and operation-policy
    /// override path as `entity`/`restrict_entity_operation`. Explicit policy
    /// entries remain serialized even when equal to the schema default, so
    /// existing descriptor contracts can migrate without metadata changes.
    pub fn entity_with_access<E: PluginEntity>(
        &mut self,
        profile: EntityAccessProfile,
    ) -> &mut Self {
        self.entity::<E>();
        for operation in EntityOperation::ALL {
            if let Some(policy) = profile.overrides[operation as usize].clone() {
                self.restrict_entity_operation::<E>(operation.key(), policy);
            }
        }
        self
    }

    /// Enables host Activity attachment for an owned entity. This is an
    /// owner-published generic association contract, not a list of producers.
    pub fn entity_activity<E: PluginEntity>(
        &mut self,
        attach: AccessPolicy,
        read: AccessPolicy,
    ) -> &mut Self {
        let key = E::descriptor().key;
        match self.entities.get_mut(&key) {
            Some(entity) => {
                entity.activity = Some(plugmatica_protocol::ActivitySubjectPolicy { attach, read })
            }
            None => self
                .registration_errors
                .push(format!("unknown entity '{key}' for Activity association")),
        }
        self
    }

    /// Opts an owned managed entity type into generic typed relationships.
    /// The host enforces these policies independently of ordinary entity reads
    /// and refuses references to missing or disabled entity owners.
    pub fn entity_relationships<E: PluginEntity>(
        &mut self,
        attach: AccessPolicy,
        read: AccessPolicy,
    ) -> &mut Self {
        let key = E::descriptor().key;
        match self.entities.get_mut(&key) {
            Some(entity) => {
                entity.relationships =
                    Some(plugmatica_protocol::EntityRelationshipPolicy { attach, read })
            }
            None => self.registration_errors.push(format!(
                "unknown entity '{key}' for relationship association"
            )),
        }
        self
    }

    /// Registers a typed entity augmentation. Augmentations do not own identity,
    /// scope or CRUD lifecycle; they contribute fields to the target entity's
    /// effective shape.
    pub fn entity_augmentation<A: PluginEntityAugmentation>(&mut self) -> &mut Self {
        self.entity_augmentation_descriptor(A::descriptor())
    }

    /// Low-level registration used by derive/generated code and descriptor
    /// fixtures. Plugin code should normally prefer `entity_augmentation::<A>()`.
    pub fn entity_augmentation_descriptor(
        &mut self,
        descriptor: EntityAugmentationDescriptor,
    ) -> &mut Self {
        let key = descriptor.key.trim().to_string();
        if key.is_empty() {
            self.registration_errors
                .push("entity augmentation key cannot be empty".to_string());
            return self;
        }
        if self
            .entity_augmentations
            .insert(key.clone(), descriptor)
            .is_some()
        {
            self.registration_errors.push(format!(
                "duplicate entity augmentation registration '{key}'"
            ));
        }
        self
    }

    /// Exceptional restriction for a standard entity operation. Missing
    /// overrides inherit the entity's default access (public by default).
    pub fn restrict_entity_operation<E: PluginEntity>(
        &mut self,
        operation: impl Into<String>,
        access: AccessPolicy,
    ) -> &mut Self {
        let descriptor = E::descriptor();
        let operation = operation.into();
        if !plugmatica_protocol::EntityDescriptor::STANDARD_OPERATIONS.contains(&operation.as_str())
        {
            self.registration_errors.push(format!(
                "unknown standard entity operation '{}:{}'",
                descriptor.key, operation
            ));
            return self;
        }
        self.entities
            .entry(descriptor.key.clone())
            .or_insert(descriptor)
            .operation_access
            .insert(operation, access);
        self
    }

    /// Declares new domain semantics. Unlike entity lifecycle events, custom
    /// event names cannot be inferred; once declared they are subscribable by
    /// other plugins. Ordinary events are not exposed to workflow automation.
    pub fn event(&mut self, key: impl Into<String>) -> &mut Self {
        self.event_with_access(key, AccessPolicy::public())
    }

    /// Declares an ordinary event with access policy but no workflow automation contract.
    pub fn event_with_access(&mut self, key: impl Into<String>, access: AccessPolicy) -> &mut Self {
        self.event_contract(
            key,
            "",
            "",
            access,
            serde_json::json!({}),
            1,
            WorkflowEventPolicy::default(),
        )
    }

    /// Declares a typed owned event contract, including explicit workflow automation policy.
    ///
    /// Source-less tooling derives workflow event-trigger descriptors from these declarations;
    /// plugins do not register a second workflow node for the same event.
    pub fn event_contract(
        &mut self,
        key: impl Into<String>,
        title: impl Into<String>,
        description: impl Into<String>,
        access: AccessPolicy,
        payload_schema: Value,
        contract_version: u32,
        workflow: WorkflowEventPolicy,
    ) -> &mut Self {
        let key = normalize_key(key.into(), "event", &mut self.registration_errors);
        if let Some(key) = key {
            let mut descriptor = BackendEventDescriptor {
                key: key.clone(),
                access,
                title: title.into(),
                title_key: None,
                description: description.into(),
                description_key: None,
                payload_schema,
                contract_version,
                contract_fingerprint: String::new(),
                workflow,
                activity: None,
            };
            descriptor.contract_fingerprint = descriptor.generated_contract_fingerprint();
            if self.events.insert(key, descriptor).is_some() {
                self.registration_errors
                    .push("duplicate event declaration".to_string());
            }
        }
        self
    }

    /// Explicitly opt an owned, declared event into host Activity history.
    /// `subjects_field` identifies a top-level payload array of typed
    /// `ActivitySubject`s; every association is authorized by the host.
    pub fn event_activity(&mut self, key: &str, subjects_field: impl Into<String>) -> &mut Self {
        let key = key.trim().to_ascii_lowercase();
        let opt_in = plugmatica_protocol::ActivityEventOptIn {
            version: plugmatica_protocol::ACTIVITY_CONTRACT_VERSION,
            subjects_field: subjects_field.into(),
        };
        match self.events.get_mut(&key) {
            Some(descriptor) => {
                if let Err(error) = opt_in.validate() {
                    self.registration_errors
                        .push(format!("event '{key}': {error}"));
                } else {
                    descriptor.activity = Some(opt_in);
                    descriptor.contract_fingerprint = descriptor.generated_contract_fingerprint();
                }
            }
            None => self
                .registration_errors
                .push(format!("unknown event '{key}' for Activity opt-in")),
        }
        self
    }

    /// Assigns owner-local i18n keys to an event contract registered immediately before or earlier.
    ///
    /// The keys are presentation metadata only and do not affect the executable
    /// event fingerprint used by published workflows.
    pub fn event_localization(
        &mut self,
        key: &str,
        title_key: impl Into<String>,
        description_key: impl Into<String>,
    ) -> &mut Self {
        let key = key.trim().to_ascii_lowercase();
        match self.events.get_mut(&key) {
            Some(descriptor) => {
                descriptor.title_key = Some(title_key.into());
                descriptor.description_key = Some(description_key.into());
                descriptor.contract_fingerprint = descriptor.generated_contract_fingerprint();
            }
            None => self
                .registration_errors
                .push(format!("cannot localize unknown event '{key}'")),
        }
        self
    }

    /// On event.
    pub fn on_event(
        &mut self,
        registration_key: impl Into<String>,
        target: BackendEventTarget,
        order: i32,
        handler: EventHandler,
    ) -> &mut Self {
        let key = registration_key.into();
        if self.subscriptions.contains_key(&key) {
            self.registration_errors
                .push(format!("duplicate event subscription '{key}'"));
            return self;
        }
        self.subscriptions.insert(
            key.clone(),
            EventRegistration {
                descriptor: EventSubscriptionDescriptor {
                    key: key.clone(),
                    target,
                    handler: key.clone(),
                    order,
                },
                handler,
            },
        );
        self
    }

    /// Subscribe once to deletions of every installed owner that opts into
    /// generic relationships. The host only supplies trusted owner, type and PID;
    /// no arbitrary entity fields are exposed and non-opted-in types are silent.
    pub fn on_relationship_subject_deleted(
        &mut self,
        registration_key: impl Into<String>,
        order: i32,
        handler: EventHandler,
    ) -> &mut Self {
        self.on_event(
            registration_key,
            BackendEventTarget::new(
                plugmatica_protocol::RELATIONSHIP_DELETE_SOURCE,
                plugmatica_protocol::RELATIONSHIP_DELETE_EVENT,
            ),
            order,
            handler,
        )
    }

    /// On entity created.
    pub fn on_entity_created(
        &mut self,
        registration_key: impl Into<String>,
        plugin: impl Into<String>,
        entity: impl Into<String>,
        order: i32,
        handler: EventHandler,
    ) -> &mut Self {
        let entity = entity.into();
        self.on_event(
            registration_key,
            BackendEventTarget::new(plugin, format!("entity.{entity}.created")),
            order,
            handler,
        )
    }

    /// On entity updated.
    pub fn on_entity_updated(
        &mut self,
        registration_key: impl Into<String>,
        plugin: impl Into<String>,
        entity: impl Into<String>,
        order: i32,
        handler: EventHandler,
    ) -> &mut Self {
        let entity = entity.into();
        self.on_event(
            registration_key,
            BackendEventTarget::new(plugin, format!("entity.{entity}.updated")),
            order,
            handler,
        )
    }

    /// On entity deleted.
    pub fn on_entity_deleted(
        &mut self,
        registration_key: impl Into<String>,
        plugin: impl Into<String>,
        entity: impl Into<String>,
        order: i32,
        handler: EventHandler,
    ) -> &mut Self {
        let entity = entity.into();
        self.on_event(
            registration_key,
            BackendEventTarget::new(plugin, format!("entity.{entity}.deleted")),
            order,
            handler,
        )
    }

    /// Operation hook.
    pub fn operation_hook(
        &mut self,
        registration_key: impl Into<String>,
        target: BackendOperationTarget,
        phases: impl IntoIterator<Item = BackendOperationPhase>,
        order: i32,
        handler: OperationHookHandler,
    ) -> &mut Self {
        let key = registration_key.into();
        if self.hooks.contains_key(&key) {
            self.registration_errors
                .push(format!("duplicate operation hook '{key}'"));
            return self;
        }
        let mut phases = phases.into_iter().collect::<Vec<_>>();
        phases.sort_by_key(|phase| match phase {
            BackendOperationPhase::Before => 0,
            BackendOperationPhase::After => 1,
            BackendOperationPhase::Error => 2,
            BackendOperationPhase::Finally => 3,
        });
        phases.dedup();
        if phases.is_empty() {
            self.registration_errors
                .push(format!("operation hook '{key}' has no phases"));
            return self;
        }
        self.hooks.insert(
            key.clone(),
            HookRegistration {
                descriptor: OperationHookDescriptor {
                    key: key.clone(),
                    target,
                    phases,
                    handler: key.clone(),
                    order,
                },
                handler,
            },
        );
        self
    }

    /// Before operation.
    pub fn before_operation(
        &mut self,
        registration_key: impl Into<String>,
        target: BackendOperationTarget,
        order: i32,
        handler: OperationHookHandler,
    ) -> &mut Self {
        self.operation_hook(
            registration_key,
            target,
            [BackendOperationPhase::Before],
            order,
            handler,
        )
    }

    /// After operation.
    pub fn after_operation(
        &mut self,
        registration_key: impl Into<String>,
        target: BackendOperationTarget,
        order: i32,
        handler: OperationHookHandler,
    ) -> &mut Self {
        self.operation_hook(
            registration_key,
            target,
            [BackendOperationPhase::After],
            order,
            handler,
        )
    }

    /// Provider point.
    pub fn provider_point(
        &mut self,
        key: impl Into<String>,
        contract: BackendContractDefinition,
        multiple: bool,
    ) -> &mut Self {
        self.provider_point_with_access(key, AccessPolicy::public(), contract, multiple)
    }

    /// Provider point with access.
    pub fn provider_point_with_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        contract: BackendContractDefinition,
        multiple: bool,
    ) -> &mut Self {
        let key = key.into();
        if self
            .provider_points
            .insert(
                key.clone(),
                ProviderPointDescriptor {
                    key: key.clone(),
                    contract,
                    access,
                    multiple,
                },
            )
            .is_some()
        {
            self.registration_errors
                .push(format!("duplicate provider point '{key}'"));
        }
        self
    }

    /// Registers a provider contribution handler.
    pub fn provide(
        &mut self,
        registration_key: impl Into<String>,
        target: ProviderTarget,
        contract: BackendContractRequirement,
        order: i32,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_provider(
            registration_key.into(),
            target,
            contract,
            order,
            Arc::new(handler),
        );
        self
    }

    /// Registers a typed provider contribution using the same provider contract
    /// and host dispatch as `provide`.
    pub fn provide_typed<I, O>(
        &mut self,
        registration_key: impl Into<String>,
        target: ProviderTarget,
        contract: BackendContractRequirement,
        order: i32,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.insert_provider(
            registration_key.into(),
            target,
            contract,
            order,
            handler.into_handler(),
        );
        self
    }

    fn insert_provider(
        &mut self,
        key: String,
        target: ProviderTarget,
        contract: BackendContractRequirement,
        order: i32,
        handler: RegisteredValueHandler,
    ) {
        if self.providers.contains_key(&key) {
            self.registration_errors
                .push(format!("duplicate provider contribution '{key}'"));
            return;
        }
        self.providers.insert(
            key.clone(),
            ProviderRegistration {
                descriptor: ProviderContributionDescriptor {
                    key: key.clone(),
                    target,
                    contract,
                    handler: key.clone(),
                    order,
                },
                handler,
            },
        );
    }

    /// Registers one source-less workflow action contract.
    ///
    /// Register the referenced command or job through the normal SDK operation
    /// API first. Registry/package validation rejects a missing target or a
    /// target whose required actor scope is absent from this action contract.
    pub fn workflow_action(&mut self, mut action: WorkflowAction) -> &mut Self {
        let backing_scope = match action.descriptor.executor.as_ref() {
            Some(WorkflowNodeExecutor::Command { command }) => self
                .commands
                .get(command)
                .and_then(|registration| registration.descriptor.access.required_scope.as_ref()),
            Some(WorkflowNodeExecutor::Job { job }) => self
                .jobs
                .get(job)
                .and_then(|registration| registration.descriptor.access.required_scope.as_ref()),
            _ => None,
        };
        if let Some(scope) = backing_scope {
            if !action.descriptor.required_scopes.contains(scope) {
                action.descriptor.required_scopes.push(scope.clone());
            }
        }
        action.descriptor.required_scopes.sort();
        action.descriptor.required_scopes.dedup();
        self.workflow_node(action.descriptor)
    }

    /// Registers one source-less managed connection type descriptor.
    pub fn connection_type(&mut self, descriptor: ConnectionTypeDescriptor) -> &mut Self {
        let key = descriptor.key.trim().to_ascii_lowercase();
        let owner = key.split(':').next().unwrap_or_default();
        for error in descriptor.validate(owner) {
            self.registration_errors
                .push(format!("connection type '{}': {error}", descriptor.key));
        }
        if self
            .connection_types
            .insert(key.clone(), descriptor)
            .is_some()
        {
            self.registration_errors
                .push(format!("duplicate connection type registration '{key}'"));
        }
        self
    }

    /// Declares a typed, immutable configuration slot owned by this plugin.
    /// Values are written only through the host management capability.
    pub fn configuration_variable(
        &mut self,
        descriptor: ConfigurationVariableDescriptor,
    ) -> &mut Self {
        let key = descriptor.key.clone();
        let owner = key.split(':').next().unwrap_or_default();
        self.registration_errors.extend(descriptor.validate(owner));
        if self
            .configuration_variables
            .insert(key.clone(), descriptor)
            .is_some()
        {
            self.registration_errors.push(format!(
                "duplicate configuration variable registration '{key}'"
            ));
        }
        self
    }

    /// Registers a fully-described source-less workflow node contract.
    pub fn workflow_node(&mut self, mut descriptor: WorkflowNodeDescriptor) -> &mut Self {
        let key = descriptor.node_type.trim().to_ascii_lowercase();
        if key.is_empty() {
            self.registration_errors
                .push("workflow node type cannot be empty".into());
            return self;
        }
        descriptor.node_type = key.clone();
        descriptor.contract_fingerprint = descriptor.executable_contract_fingerprint();
        if self
            .workflow_nodes
            .insert(key.clone(), descriptor)
            .is_some()
        {
            self.registration_errors
                .push(format!("duplicate workflow node registration '{key}'"));
        }
        self
    }

    /// Builds the backend descriptor represented by this registry.
    pub fn descriptor(&self) -> PluginBackendDescriptor {
        let mut descriptor = PluginBackendDescriptor::default();
        descriptor.entities = self.entities.values().cloned().collect();
        descriptor.entity_augmentations = self.entity_augmentations.values().cloned().collect();
        descriptor.routes = self.routes.iter().map(Route::descriptor).collect();
        descriptor.commands = self
            .commands
            .values()
            .map(|x| x.descriptor.clone())
            .collect();
        descriptor.queries = self
            .queries
            .values()
            .map(|x| x.descriptor.clone())
            .collect();
        descriptor.provider_points = self.provider_points.values().cloned().collect();
        descriptor.provider_contributions = self
            .providers
            .values()
            .map(|x| x.descriptor.clone())
            .collect();
        descriptor.events = self.events.values().cloned().collect();
        descriptor.subscriptions = self
            .subscriptions
            .values()
            .map(|x| x.descriptor.clone())
            .collect();
        descriptor.operation_hooks = self.hooks.values().map(|x| x.descriptor.clone()).collect();
        descriptor.jobs = self.jobs.values().map(|x| x.descriptor.clone()).collect();
        descriptor.custom_operations = self
            .custom_operations
            .values()
            .map(|value| value.descriptor.clone())
            .collect();
        descriptor.connection_types = self.connection_types.values().cloned().collect();
        descriptor.configuration_variables =
            self.configuration_variables.values().cloned().collect();
        descriptor.workflow_nodes = self.workflow_nodes.values().cloned().collect();
        descriptor.validation_errors = self.validate();
        descriptor
            .routes
            .sort_by(|a, b| a.path.cmp(&b.path).then(a.method.cmp(&b.method)));
        descriptor
    }

    /// Validates this value against the public protocol contract.
    pub fn validate(&self) -> Vec<String> {
        let mut errors = self.registration_errors.clone();
        let mut identifiers = HashSet::new();

        for entity in self.entities.values() {
            validate_key(&entity.key, "entity", &mut errors);
            validate_access_policy(
                &entity.access,
                &format!("entity '{}'.access", entity.key),
                &mut errors,
            );
            if entity.schema_version == 0 {
                errors.push(format!(
                    "entity '{}' schema version must be >= 1",
                    entity.key
                ));
            }
            let id_count = entity.fields.iter().filter(|field| field.id).count();
            if id_count != 1 {
                errors.push(format!(
                    "entity '{}' must contain exactly one id field; found {id_count}",
                    entity.key
                ));
            }
            let mut field_names = HashSet::new();
            for field in &entity.fields {
                validate_key(&field.name, "entity field", &mut errors);
                if !field_names.insert(field.name.trim().to_string()) {
                    errors.push(format!(
                        "entity '{}' contains duplicate field '{}'",
                        entity.key, field.name
                    ));
                }
                if field.indexed && field.access.sensitivity != FieldSensitivity::Normal {
                    errors.push(format!(
                        "entity '{}.{}' cannot index sensitive/secret data",
                        entity.key, field.name
                    ));
                }
                if field.access.sensitivity == FieldSensitivity::Secret
                    && (field.access.read_capability.is_some()
                        || field.access.write_capability.is_some())
                {
                    errors.push(format!("entity '{}.{}' is secret and cannot declare cross-plugin field capabilities", entity.key, field.name));
                }
                validate_entity_ref_field(
                    field,
                    &format!("entity '{}.{}'", entity.key, field.name),
                    &mut errors,
                );
            }
            for (operation, access) in &entity.operation_access {
                if !plugmatica_protocol::EntityDescriptor::STANDARD_OPERATIONS
                    .contains(&operation.as_str())
                {
                    errors.push(format!(
                        "entity '{}' restricts unknown standard operation '{}'",
                        entity.key, operation
                    ));
                }
                validate_access_policy(
                    access,
                    &format!("entity '{}'.operation '{}'.access", entity.key, operation),
                    &mut errors,
                );
            }
        }

        for augmentation in self.entity_augmentations.values() {
            validate_key(&augmentation.key, "entity augmentation", &mut errors);
            if augmentation.schema_version == 0 {
                errors.push(format!(
                    "entity augmentation '{}' schema version must be >= 1",
                    augmentation.key
                ));
            }
            validate_target_key(
                augmentation.target.plugin(),
                "entity augmentation target plugin",
                &mut errors,
            );
            match &augmentation.target {
                plugmatica_protocol::EntityAugmentationTarget::Entity { entity, .. } => {
                    validate_target_key(entity, "entity augmentation target entity", &mut errors);
                }
                plugmatica_protocol::EntityAugmentationTarget::Augmentation {
                    augmentation,
                    ..
                } => {
                    validate_target_key(
                        augmentation,
                        "entity augmentation target augmentation",
                        &mut errors,
                    );
                }
            }
            let mut field_names = HashSet::new();
            for field in &augmentation.fields {
                validate_key(&field.name, "entity augmentation field", &mut errors);
                if field.id {
                    errors.push(format!(
                        "entity augmentation '{}.{}' cannot declare an id field",
                        augmentation.key, field.name
                    ));
                }
                if !field.nullable {
                    errors.push(format!(
                                "entity augmentation '{}.{}' must be nullable until augmentation migrations/defaults are supported",
                                augmentation.key, field.name
                            ));
                }
                if field.access.sensitivity == FieldSensitivity::Secret {
                    errors.push(format!(
                                "entity augmentation '{}.{}' cannot be secret; augmentation secret ownership is not supported by the current backend contract",
                                augmentation.key, field.name
                            ));
                }
                if !field_names.insert(field.name.trim().to_string()) {
                    errors.push(format!(
                        "entity augmentation '{}' contains duplicate field '{}'",
                        augmentation.key, field.name
                    ));
                }
                if field.indexed && field.access.sensitivity != FieldSensitivity::Normal {
                    errors.push(format!(
                        "entity augmentation '{}.{}' cannot index sensitive/secret data",
                        augmentation.key, field.name
                    ));
                }
                if field.access.sensitivity == FieldSensitivity::Secret
                    && (field.access.read_capability.is_some()
                        || field.access.write_capability.is_some())
                {
                    errors.push(format!(
                                "entity augmentation '{}.{}' is secret and cannot declare cross-plugin field capabilities",
                                augmentation.key, field.name
                            ));
                }
                validate_entity_ref_field(
                    field,
                    &format!("entity augmentation '{}.{}'", augmentation.key, field.name),
                    &mut errors,
                );
            }
        }

        for route in &self.routes {
            let descriptor = route.descriptor();
            validate_access_policy(
                &descriptor.access,
                &format!("route '{} {}'.access", descriptor.method, descriptor.path),
                &mut errors,
            );
        }
        for (label, registrations) in [
            ("command", &self.commands),
            ("query", &self.queries),
            ("job", &self.jobs),
        ] {
            for (key, registration) in registrations {
                duplicate_identity(label, key, &mut identifiers, &mut errors);
                validate_access_policy(
                    &registration.descriptor.access,
                    &format!("{label} '{key}'.access"),
                    &mut errors,
                );
                if let Some(contract) = &registration.descriptor.contract {
                    errors.extend(contract.validation_errors(&format!("{label} '{key}'.contract")));
                }
            }
        }
        for ((surface, operation), registration) in &self.custom_operations {
            validate_key(surface, "custom backend surface", &mut errors);
            validate_key(operation, "custom backend operation", &mut errors);
            validate_access_policy(
                &registration.descriptor.access,
                &format!("custom backend operation '{surface}:{operation}'.access"),
                &mut errors,
            );
        }
        for (key, point) in &self.provider_points {
            validate_key(key, "provider point", &mut errors);
            validate_access_policy(
                &point.access,
                &format!("provider point '{key}'.access"),
                &mut errors,
            );
            errors.extend(
                point
                    .contract
                    .validation_errors(&format!("provider point '{key}'.contract")),
            );
        }
        for (key, event) in &self.events {
            validate_key(key, "event", &mut errors);
            validate_access_policy(&event.access, &format!("event '{key}'.access"), &mut errors);
            if event.contract_version == 0 {
                errors.push(format!(
                    "event '{key}' contractVersion must be greater than zero"
                ));
            }
            if event.contract_fingerprint.len() != 64
                || !event
                    .contract_fingerprint
                    .chars()
                    .all(|c| c.is_ascii_hexdigit())
            {
                errors.push(format!(
                    "event '{key}' contractFingerprint must be a 64-character SHA-256 hex digest"
                ));
            }
            if (event.workflow.triggerable || event.workflow.publishable)
                && event.title.trim().is_empty()
            {
                errors.push(format!("workflow-visible event '{key}' requires a title"));
            }
            if (event.workflow.triggerable || event.workflow.publishable)
                && !event.payload_schema.is_object()
            {
                errors.push(format!(
                    "workflow-visible event '{key}' payloadSchema must be a JSON Schema object"
                ));
            }
            if let Some(activity) = &event.activity {
                if let Err(error) = activity.validate() {
                    errors.push(format!("event '{key}': {error}"));
                }
                if event.title.trim().is_empty() {
                    errors.push(format!(
                        "Activity event '{key}' requires a safe fallback title"
                    ));
                } else if let Err(error) = plugmatica_protocol::validate_presentation(
                    &event.title,
                    event.title_key.as_deref(),
                ) {
                    errors.push(format!("event '{key}': {error}"));
                }
                if event.access.visibility != plugmatica_protocol::ExtensionVisibility::Public {
                    errors.push(format!(
                        "Activity event '{key}' must have public event access in v1"
                    ));
                }
            }
            let mut scopes = HashSet::new();
            for scope in &event.workflow.required_scopes {
                let scope = scope.trim();
                if scope.is_empty() {
                    errors.push(format!(
                        "event '{key}' workflow.requiredScopes cannot contain an empty scope"
                    ));
                } else if !scopes.insert(scope.to_string()) {
                    errors.push(format!(
                        "event '{key}' workflow.requiredScopes contains duplicate scope '{scope}'"
                    ));
                }
            }
        }
        for (key, node) in &self.workflow_nodes {
            let owner = key.split(':').next().unwrap_or_default();
            errors.extend(node.validate(owner));

            let target = match node.executor.as_ref() {
                Some(WorkflowNodeExecutor::Command { command }) => self
                    .commands
                    .get(command)
                    .map(|registration| ("command", command.as_str(), registration)),
                _ => None,
            };
            let job_target = match node.executor.as_ref() {
                Some(WorkflowNodeExecutor::Job { job }) => self
                    .jobs
                    .get(job)
                    .map(|registration| ("job", job.as_str(), registration)),
                _ => None,
            };
            let target = target.or(job_target);
            match (node.executor.as_ref(), target) {
                (Some(WorkflowNodeExecutor::Command { command }), None) => errors.push(format!(
                    "workflow action '{key}' references unregistered command '{command}'"
                )),
                (Some(WorkflowNodeExecutor::Job { job }), None) => errors.push(format!(
                    "workflow action '{key}' references unregistered job '{job}'"
                )),
                (_, Some((kind, operation, registration))) => {
                    if let Some(required_scope) = registration
                        .descriptor
                        .access
                        .required_scope
                        .as_deref()
                        .map(str::trim)
                        .filter(|scope| !scope.is_empty())
                    {
                        if !node
                            .required_scopes
                            .iter()
                            .any(|scope| scope == required_scope)
                        {
                            errors.push(format!(
                                "workflow action '{key}' must declare required scope '{required_scope}' from backing {kind} '{operation}'"
                            ));
                        }
                    }
                }
                _ => {}
            }
        }
        for (key, registration) in &self.providers {
            validate_key(key, "provider contribution", &mut errors);
            errors.extend(
                registration
                    .descriptor
                    .target
                    .validation_errors(&format!("provider contribution '{key}'.target")),
            );
            if let Some(plugin) = registration.descriptor.target.direct_plugin() {
                validate_target_key(plugin, "provider target plugin", &mut errors);
            }
            validate_target_key(
                &registration.descriptor.target.provider,
                "provider target",
                &mut errors,
            );
            errors.extend(
                registration
                    .descriptor
                    .contract
                    .validation_errors(&format!("provider contribution '{key}'.contract")),
            );
        }
        for (key, registration) in &self.subscriptions {
            validate_key(key, "event subscription", &mut errors);
            validate_target_key(
                &registration.descriptor.target.plugin,
                "event target plugin",
                &mut errors,
            );
            validate_target_key(
                &registration.descriptor.target.event,
                "event target",
                &mut errors,
            );
        }
        for (key, registration) in &self.hooks {
            validate_key(key, "operation hook", &mut errors);
            errors.extend(
                registration
                    .descriptor
                    .target
                    .validation_errors(&format!("operation hook '{key}'.target")),
            );
            if let Some(plugin) = registration.descriptor.target.direct_plugin() {
                validate_target_key(plugin, "operation target plugin", &mut errors);
            }

            validate_operation_target_key(&registration.descriptor.target, &mut errors);
            validate_target_key(
                &registration.descriptor.target.operation,
                "operation target operation",
                &mut errors,
            );
        }

        errors
    }

    /// Dispatches a guest invocation to the registered backend handler.
    pub fn handle(&self, request: GuestInvocationRequest) -> GuestInvocationResponse {
        if let Some(error) = self.validate().into_iter().next() {
            return GuestInvocationResponse::failure(Error::internal(error).to_protocol());
        }

        let context = PluginContext::new(request.context);
        let result: Result<GuestInvocationValue> = match request.invocation {
            GuestInvocation::Http { request } => self
                .dispatch_http(context, request)
                .map(GuestInvocationValue::Http),
            GuestInvocation::Command { key, payload } => self
                .dispatch_value(&self.commands, &key, context, payload)
                .map(GuestInvocationValue::Json),
            GuestInvocation::Query { key, payload } => self
                .dispatch_value(&self.queries, &key, context, payload)
                .map(GuestInvocationValue::Json),
            GuestInvocation::Custom {
                surface,
                operation,
                payload,
            } => self
                .custom_operations
                .get(&(surface.clone(), operation.clone()))
                .ok_or_else(|| {
                    Error::not_found(
                        "custom_operation_not_found",
                        format!(
                            "Custom backend operation '{surface}:{operation}' is not registered"
                        ),
                    )
                })
                .and_then(|registration| (registration.handler)(context, payload))
                .map(GuestInvocationValue::Json),
            GuestInvocation::ProviderContribution {
                registration_key,
                payload,
            } => self
                .providers
                .get(&registration_key)
                .ok_or_else(|| {
                    Error::not_found(
                        "provider_registration_not_found",
                        format!("Provider contribution '{registration_key}' is not registered"),
                    )
                })
                .and_then(|registration| (registration.handler)(context, payload))
                .map(GuestInvocationValue::Json),
            GuestInvocation::EventSubscription {
                registration_key,
                event,
            } => self
                .subscriptions
                .get(&registration_key)
                .ok_or_else(|| {
                    Error::not_found(
                        "event_subscription_not_found",
                        format!("Event subscription '{registration_key}' is not registered"),
                    )
                })
                .and_then(|registration| (registration.handler)(context, event))
                .map(|_| GuestInvocationValue::Unit(plugmatica_protocol::GuestUnit {})),
            GuestInvocation::OperationHook {
                registration_key,
                operation,
            } => self
                .hooks
                .get(&registration_key)
                .ok_or_else(|| {
                    Error::not_found(
                        "operation_hook_not_found",
                        format!("Operation hook '{registration_key}' is not registered"),
                    )
                })
                .and_then(|registration| (registration.handler)(context, operation))
                .map(GuestInvocationValue::Hook),
            GuestInvocation::Job { key, payload } => self
                .dispatch_value(&self.jobs, &key, context, payload)
                .map(GuestInvocationValue::Json),
        };

        match result {
            Ok(value) => GuestInvocationResponse::success(value),
            Err(error) => GuestInvocationResponse::failure(error.to_protocol()),
        }
    }

    fn dispatch_value(
        &self,
        registrations: &BTreeMap<String, ValueRegistration>,
        key: &str,
        context: PluginContext,
        payload: Value,
    ) -> Result<Value> {
        let registration = registrations.get(key).ok_or_else(|| {
            Error::not_found(
                "handler_not_found",
                format!("Backend handler '{key}' is not registered"),
            )
        })?;
        (registration.handler)(context, payload)
    }

    fn dispatch_http(
        &self,
        context: PluginContext,
        protocol_request: plugmatica_protocol::PluginHttpRequest,
    ) -> Result<plugmatica_protocol::PluginHttpResponse> {
        let mut request = Request::from_protocol(protocol_request)?;
        let mut candidates = self
            .routes
            .iter()
            .filter(|route| route.method() == request.method())
            .filter_map(|route| {
                route
                    .match_path(request.path())
                    .map(|matched| (route, matched))
            })
            .collect::<Vec<_>>();
        candidates.sort_by_key(|candidate| std::cmp::Reverse(candidate.1.score));
        if let Some((route, matched)) = candidates.into_iter().next() {
            request.set_params(matched.params);
            return (route.handler())(context, request).map(Response::into_protocol);
        }
        let mut allowed = self
            .routes
            .iter()
            .filter(|route| route.match_path(request.path()).is_some())
            .map(|route| route.method().as_str())
            .collect::<Vec<_>>();
        allowed.sort_unstable();
        allowed.dedup();
        if !allowed.is_empty() {
            return Ok(Response::new(crate::StatusCode::METHOD_NOT_ALLOWED)
                .allow(allowed)
                .into_protocol());
        }
        Err(Error::not_found(
            "route_not_found",
            format!(
                "No plugin route matches '{} {}'",
                request.method(),
                request.path()
            ),
        ))
    }
}

fn validate_entity_ref_field(
    field: &plugmatica_protocol::EntityFieldDescriptor,
    label: &str,
    errors: &mut Vec<String>,
) {
    match (field.kind, field.entity_ref.as_ref()) {
        (plugmatica_protocol::EntityFieldKind::EntityRef, Some(target)) => {
            if let Err(error) = target.validate() {
                errors.push(format!("{label} has invalid EntityRef target: {error}"));
            }
        }
        (plugmatica_protocol::EntityFieldKind::EntityRef, None) => errors.push(format!(
            "{label} must declare EntityRef target plugin/entity metadata"
        )),
        (_, Some(_)) => errors.push(format!(
            "{label} declares EntityRef target metadata but is not EntityRef"
        )),
        (_, None) => {}
    }
}

fn normalize_key(value: String, label: &str, errors: &mut Vec<String>) -> Option<String> {
    let value = value.trim();
    if value.is_empty() {
        errors.push(format!("{label} key cannot be empty"));
        return None;
    }
    if value.chars().any(char::is_control) || value.contains(char::is_whitespace) {
        errors.push(format!(
            "{label} key '{value}' contains invalid whitespace/control characters"
        ));
        return None;
    }
    Some(value.to_string())
}

fn validate_key(value: &str, label: &str, errors: &mut Vec<String>) {
    let value = value.trim();
    if value.is_empty() {
        errors.push(format!("{label} key cannot be empty"));
    } else if value.chars().any(char::is_control) || value.contains(char::is_whitespace) {
        errors.push(format!(
            "{label} key '{value}' contains invalid whitespace/control characters"
        ));
    }
}

fn validate_target_key(value: &str, label: &str, errors: &mut Vec<String>) {
    let value = value.trim();
    if value.is_empty() {
        errors.push(format!("{label} cannot be empty"));
    } else if value.chars().any(char::is_control) || value.contains(char::is_whitespace) {
        errors.push(format!(
            "{label} '{value}' contains invalid whitespace/control characters"
        ));
    }
}

fn validate_operation_target_key(target: &BackendOperationTarget, errors: &mut Vec<String>) {
    if target.surface == BackendSurface::Route {
        validate_route_operation_target_key(&target.key, errors);
    } else {
        validate_target_key(&target.key, "operation target key", errors);
    }
}

fn validate_route_operation_target_key(value: &str, errors: &mut Vec<String>) {
    let value = value.trim();
    if value.is_empty() {
        errors.push("operation route target key cannot be empty".to_string());
        return;
    }
    if value.chars().any(char::is_control) {
        errors.push(format!(
            "operation route target key '{value}' contains invalid control characters"
        ));
        return;
    }

    let Some((method, path)) = value.split_once(' ') else {
        errors.push(format!(
            "operation route target key '{value}' must be '<METHOD> <PATH>'"
        ));
        return;
    };
    if method.is_empty() || method.contains(char::is_whitespace) {
        errors.push(format!(
            "operation route target key '{value}' contains an invalid HTTP method"
        ));
    }
    if path.is_empty() || !path.starts_with('/') || path.contains(char::is_whitespace) {
        errors.push(format!(
            "operation route target key '{value}' contains an invalid route path"
        ));
    }
}

fn validate_access_policy(access: &AccessPolicy, label: &str, errors: &mut Vec<String>) {
    let capability = access
        .capability
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    match access.visibility {
        ExtensionVisibility::Protected if capability.is_none() => {
            errors.push(format!("{label}: protected visibility requires capability"));
        }
        ExtensionVisibility::Protected => {}
        _ if access.capability.is_some() => {
            errors.push(format!(
                "{label}: capability is only valid for protected visibility"
            ));
        }
        _ => {}
    }
    if access
        .required_scope
        .as_deref()
        .is_some_and(|value| value.trim().is_empty())
    {
        errors.push(format!("{label}: required scope cannot be empty"));
    }
}

fn duplicate_identity(kind: &str, key: &str, seen: &mut HashSet<String>, errors: &mut Vec<String>) {
    let identity = format!("{kind}:{key}");
    if !seen.insert(identity.clone()) {
        errors.push(format!("duplicate backend identity '{identity}'"));
    }
}

/// Convenience constructors for operation targets. Standard primitives are
/// hookable automatically; these helpers are for contributors targeting them.
pub struct Operations;
impl Operations {
    /// Returns the operation namespace for an entity contract.
    pub fn entity(
        plugin: impl Into<String>,
        entity: impl Into<String>,
        operation: impl Into<String>,
    ) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Entity, entity, operation)
    }
    /// Returns the operation namespace for a command contract.
    pub fn command(
        plugin: impl Into<String>,
        command: impl Into<String>,
    ) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Command, command, "execute")
    }
    /// Returns a provider-independent command operation target resolved from a
    /// versioned public operation contract.
    pub fn command_capability(
        command: impl Into<String>,
        contract: BackendContractRequirement,
        required: bool,
    ) -> BackendOperationTarget {
        BackendOperationTarget::capability(
            BackendSurface::Command,
            command,
            "execute",
            contract,
            required,
        )
    }

    /// Returns the operation namespace for a query contract.
    pub fn query(plugin: impl Into<String>, query: impl Into<String>) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Query, query, "execute")
    }
    /// Returns a provider-independent query operation target resolved from a
    /// versioned public operation contract.
    pub fn query_capability(
        query: impl Into<String>,
        contract: BackendContractRequirement,
        required: bool,
    ) -> BackendOperationTarget {
        BackendOperationTarget::capability(
            BackendSurface::Query,
            query,
            "execute",
            contract,
            required,
        )
    }

    /// Returns the operation namespace for a provider contract.
    pub fn provider(
        plugin: impl Into<String>,
        provider: impl Into<String>,
    ) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Provider, provider, "resolve")
    }
    /// Returns the operation namespace for a background job contract.
    pub fn job(plugin: impl Into<String>, job: impl Into<String>) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Job, job, "run")
    }
    /// Returns a provider-independent job operation target resolved from a
    /// versioned public operation contract.
    pub fn job_capability(
        job: impl Into<String>,
        contract: BackendContractRequirement,
        required: bool,
    ) -> BackendOperationTarget {
        BackendOperationTarget::capability(BackendSurface::Job, job, "run", contract, required)
    }

    /// Returns the operation namespace for an HTTP route contract.
    pub fn route(
        plugin: impl Into<String>,
        method: Method,
        path: impl AsRef<str>,
    ) -> BackendOperationTarget {
        BackendOperationTarget::new(
            plugin,
            BackendSurface::Route,
            format!("{} {}", method.as_str(), path.as_ref().trim()),
            "execute",
        )
    }
    /// Builds a custom operation namespace.
    pub fn custom(
        plugin: impl Into<String>,
        surface: impl Into<String>,
        operation: impl Into<String>,
    ) -> BackendOperationTarget {
        BackendOperationTarget::new(plugin, BackendSurface::Custom, surface, operation)
    }
}

#[cfg(test)]
#[path = "../tests/unit/registry.rs"]
mod tests;
