use super::*;

fn noop_hook(
    _ctx: PluginContext,
    _operation: OperationInvocation,
) -> Result<OperationHookResponse> {
    Ok(OperationHookResponse::default())
}

fn noop_value(_ctx: PluginContext, value: Value) -> Result<Value> {
    Ok(value)
}

#[test]
fn workflow_action_builder_projects_one_valid_source_less_contract() {
    let mut registry = PluginRegistry::new();
    registry
        .command_with_access(
            "orders.create",
            AccessPolicy::internal().requiring_scope("orders.create"),
            noop_value,
        )
        .workflow_action(
            WorkflowAction::command(
                "acme.orders:action:create",
                "Create order",
                "orders.create",
                serde_json::json!({
                    "type":"object",
                    "properties":{
                        "order":{"type":"object","properties":{"number":{"type":"string"},"token":{"type":"string","writeOnly":true}},"required":["number","token"],"additionalProperties":false}
                    },
                    "required":["order"],
                    "additionalProperties":false
                }),
                serde_json::json!({
                    "type":"object",
                    "properties":{"orderPid":{"type":"string"}},
                    "required":["orderPid"],
                    "additionalProperties":false
                }),
            )
            .description("Create an order through the owning plugin command.")
            .category("Orders")
            .icon("ShoppingCart")
            .idempotent(plugmatica_protocol::WorkflowRetryPolicy {
                max_attempts: 3,
                initial_backoff_seconds: 1,
                max_backoff_seconds: 30,
            }),
        );

    let descriptor = registry.descriptor();
    assert!(
        descriptor.validation_errors.is_empty(),
        "unexpected validation errors: {:#?}",
        descriptor.validation_errors
    );
    let action = descriptor.workflow_nodes.first().expect("workflow action");
    assert_eq!(action.contract_fingerprint.len(), 64);
    assert_eq!(action.required_scopes, vec!["orders.create"]);
    assert_eq!(
        action
            .config_schema
            .get("x-plugmatica-input-defaults")
            .and_then(Value::as_bool),
        Some(true)
    );
    assert!(action.config_schema.get("required").is_none());
    assert!(action.config_schema["properties"]["order"]
        .get("required")
        .is_none());
    assert!(action.config_schema["properties"]["order"]["properties"]
        .get("token")
        .is_none());
}

#[test]
fn workflow_job_action_derives_its_backing_scope() {
    let mut registry = PluginRegistry::new();
    registry
        .job_with_access(
            "orders.recalculate",
            AccessPolicy::internal().requiring_scope("orders.manage"),
            noop_value,
        )
        .workflow_action(WorkflowAction::job(
            "acme.orders:action:recalculate",
            "Recalculate orders",
            "orders.recalculate",
            serde_json::json!({"type":"object"}),
            serde_json::json!({
                "type":"object",
                "properties":{"updated":{"type":"integer"}},
                "required":["updated"]
            }),
        ));

    let descriptor = registry.descriptor();
    assert!(descriptor.validation_errors.is_empty());
    let action = &descriptor.workflow_nodes[0];
    assert_eq!(action.required_scopes, vec!["orders.manage"]);
    assert!(matches!(
        action.executor.as_ref(),
        Some(WorkflowNodeExecutor::Job { job }) if job == "orders.recalculate"
    ));
    assert_eq!(
        action.contract_fingerprint,
        action.executable_contract_fingerprint()
    );
}

#[test]
fn workflow_action_builder_rejects_missing_targets_and_raw_hidden_command_scopes() {
    let mut missing = PluginRegistry::new();
    missing.workflow_action(WorkflowAction::command(
        "acme.orders:action:create",
        "Create order",
        "orders.create",
        serde_json::json!({"type":"object"}),
        serde_json::json!({"type":"object"}),
    ));
    assert!(missing
        .validate()
        .iter()
        .any(|error| error.contains("unregistered command 'orders.create'")));

    let mut derived = PluginRegistry::new();
    derived
        .command_with_access(
            "orders.create",
            AccessPolicy::internal().requiring_scope("orders.create"),
            noop_value,
        )
        .workflow_action(WorkflowAction::command(
            "acme.orders:action:create",
            "Create order",
            "orders.create",
            serde_json::json!({"type":"object"}),
            serde_json::json!({"type":"object"}),
        ));
    assert!(derived.validate().is_empty());
    let mut raw_node = derived.descriptor().workflow_nodes[0].clone();
    raw_node.required_scopes.clear();

    let mut hidden_scope = PluginRegistry::new();
    hidden_scope
        .command_with_access(
            "orders.create",
            AccessPolicy::internal().requiring_scope("orders.create"),
            noop_value,
        )
        .workflow_node(raw_node);
    assert!(hidden_scope
        .validate()
        .iter()
        .any(|error| error.contains("must declare required scope 'orders.create'")));
}

#[test]
fn workflow_action_fingerprint_excludes_presentation_and_lifecycle_metadata() {
    fn fingerprint(description: &str, category: &str, field_title: &str) -> String {
        let mut registry = PluginRegistry::new();
        registry
            .command("orders.create", noop_value)
            .workflow_action(
                WorkflowAction::command(
                    "acme.orders:action:create",
                    "Create order",
                    "orders.create",
                    serde_json::json!({
                        "type":"object",
                        "properties":{"orderNumber":{"type":"string","title":field_title}}
                    }),
                    serde_json::json!({"type":"object"}),
                )
                .description(description)
                .category(category),
            );
        registry.descriptor().workflow_nodes[0]
            .contract_fingerprint
            .clone()
    }

    assert_eq!(
        fingerprint("Create an order.", "Orders", "Order number"),
        fingerprint("Creates one order.", "Sales", "Translated order number")
    );
}

#[test]
fn typed_event_contract_owns_workflow_automation_policy_and_fingerprint() {
    let mut registry = PluginRegistry::new();
    registry.event_contract(
        "customer.created",
        "Customer created",
        "Raised after commit",
        AccessPolicy::public(),
        serde_json::json!({
            "type":"object",
            "properties":{"customerPid":{"type":"string"}},
            "required":["customerPid"],
            "additionalProperties":false
        }),
        1,
        WorkflowEventPolicy {
            triggerable: true,
            publishable: false,
            required_scopes: vec!["customer.read".into()],
        },
    );

    let descriptor = registry.descriptor();
    let event = descriptor
        .events
        .iter()
        .find(|event| event.key == "customer.created")
        .unwrap();
    assert!(event.workflow.triggerable);
    assert!(!event.workflow.publishable);
    assert_eq!(event.workflow.required_scopes, vec!["customer.read"]);
    assert_eq!(event.contract_fingerprint.len(), 64);
    assert!(descriptor.workflow_nodes.is_empty());
    assert!(descriptor.current_contract_errors().is_empty());
}

#[test]
fn command_contract_and_capability_hook_are_described_without_provider_identity() {
    let mut registry = PluginRegistry::new();
    registry
        .command_with_contract_and_access(
            "customer.create",
            AccessPolicy::public(),
            BackendContractDefinition::new("plugmatica.customer.create", "1.0.0"),
            noop_value,
        )
        .after_operation(
            "after-create",
            Operations::command_capability(
                "customer.create",
                BackendContractRequirement::new("plugmatica.customer.create", "^1.0.0"),
                true,
            ),
            100,
            noop_hook,
        );

    let descriptor = registry.descriptor();
    let command = descriptor
        .commands
        .iter()
        .find(|command| command.key == "customer.create")
        .expect("versioned command descriptor");
    assert_eq!(
        command
            .contract
            .as_ref()
            .map(|contract| contract.id.as_str()),
        Some("plugmatica.customer.create")
    );

    let hook = descriptor
        .operation_hooks
        .iter()
        .find(|hook| hook.key == "after-create")
        .expect("capability hook descriptor");
    assert!(hook.target.plugin.is_empty());
    let capability = hook.target.target_capability().expect("capability target");
    assert!(capability.required);
    assert_eq!(capability.contract.id, "plugmatica.customer.create");
    assert!(descriptor.current_contract_errors().is_empty());
}

#[test]
fn route_operation_target_accepts_canonical_method_path_key() {
    let mut registry = PluginRegistry::new();
    registry.before_operation(
        "route-hook",
        Operations::route("example.target", Method::Post, "/hook"),
        100,
        noop_hook,
    );

    let errors = registry.validate();
    assert!(
        errors.is_empty(),
        "unexpected validation errors: {errors:#?}"
    );
}

#[test]
fn route_operation_target_rejects_missing_path() {
    let mut registry = PluginRegistry::new();
    registry.before_operation(
        "route-hook",
        BackendOperationTarget::new("example.target", BackendSurface::Route, "POST", "execute"),
        100,
        noop_hook,
    );

    let errors = registry.validate();
    assert!(
        errors
            .iter()
            .any(|error| error.contains("must be '<METHOD> <PATH>'")),
        "expected malformed route target validation error, got: {errors:#?}"
    );
}

#[test]
fn activity_opt_in_is_producer_owned_and_updates_only_opted_in_fingerprint() {
    let mut registry = PluginRegistry::new();
    registry.event_contract(
        "invoice.paid", "Invoice paid", "Payment accepted",
        AccessPolicy::public(),
        serde_json::json!({"type":"object","properties":{"activitySubjects":{"type":"array","items":{"type":"object"}}},"required":["activitySubjects"]}), 1,
        WorkflowEventPolicy::default(),
    );
    let before = registry.descriptor().events[0].contract_fingerprint.clone();
    registry.event_activity("invoice.paid", "activitySubjects");
    let descriptor = registry.descriptor();
    assert!(
        descriptor.current_contract_errors().is_empty(),
        "{:#?}",
        descriptor.current_contract_errors()
    );
    let opt_in = descriptor.events[0]
        .activity
        .as_ref()
        .expect("opted-in event");
    assert_eq!(
        opt_in.version,
        plugmatica_protocol::ACTIVITY_CONTRACT_VERSION
    );
    assert_eq!(opt_in.subjects_field, "activitySubjects");
    assert_ne!(before, descriptor.events[0].contract_fingerprint);
    let mut other = PluginRegistry::new();
    other.event_contract("invoice.paid", "Invoice paid", "Payment accepted",
        AccessPolicy::public(), serde_json::json!({"type":"object","properties":{"activitySubjects":{"type":"array","items":{"type":"object"}}},"required":["activitySubjects"]}), 1,
        WorkflowEventPolicy::default());
    assert_eq!(before, other.descriptor().events[0].contract_fingerprint);
}

#[test]
fn invalid_activity_opt_in_does_not_enter_descriptor() {
    let mut registry = PluginRegistry::new();
    registry.event_contract(
        "event",
        "Event occurred",
        "",
        AccessPolicy::public(),
        serde_json::json!({"type":"object"}),
        1,
        WorkflowEventPolicy::default(),
    );
    registry.event_activity("event", "/customerPid");
    let descriptor = registry.descriptor();
    assert!(descriptor.events[0].activity.is_none());
    assert!(descriptor
        .validation_errors
        .iter()
        .any(|error| error.contains("subjectsField")));
}
