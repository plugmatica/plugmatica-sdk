use super::*;

fn route(method: &str, path: &str, handler: &str) -> BackendRouteDescriptor {
    BackendRouteDescriptor {
        method: method.to_string(),
        path: path.to_string(),
        handler: handler.to_string(),
        access: AccessPolicy::public(),
    }
}

#[test]
fn current_contract_rejects_stale_versions() {
    let mut descriptor = PluginBackendDescriptor::default();
    descriptor.descriptor_version = PLUGIN_DESCRIPTOR_VERSION + 1;

    let errors = descriptor.current_contract_errors();
    assert!(errors
        .iter()
        .any(|error| error.contains("descriptorVersion must be")));
}

#[test]
fn current_contract_rejects_stale_protocol_version() {
    let mut descriptor = PluginBackendDescriptor::default();
    descriptor.protocol_version = "999.0".to_string();

    let errors = descriptor.current_contract_errors();
    assert!(errors
        .iter()
        .any(|error| error.contains("protocolVersion must be")));
}

#[test]
fn current_contract_rejects_stale_invocation_abi() {
    let mut descriptor = PluginBackendDescriptor::default();
    descriptor.invocation_abi_version = PLUGIN_INVOCATION_ABI_VERSION + 1;

    let errors = descriptor.current_contract_errors();
    assert!(errors
        .iter()
        .any(|error| error.contains("invocationAbiVersion must be")));
}

#[test]
fn current_contract_rejects_stale_host_call_abi() {
    let mut descriptor = PluginBackendDescriptor::default();
    descriptor.host_call_abi_version = PLUGIN_HOST_CALL_ABI_VERSION + 1;

    let errors = descriptor.current_contract_errors();
    assert!(errors
        .iter()
        .any(|error| error.contains("hostCallAbiVersion must be")));
}

fn provider_point(
    key: &str,
    contract_id: &str,
    version: &str,
    multiple: bool,
) -> ProviderPointDescriptor {
    ProviderPointDescriptor {
        key: key.to_string(),
        contract: BackendContractDefinition::new(contract_id, version),
        access: AccessPolicy::public(),
        multiple,
    }
}

#[test]
fn backend_contract_requirement_checks_identity_and_semver() {
    let definition = BackendContractDefinition::new("documents.renderer", "2.3.0");

    assert!(definition
        .compatibility_errors(
            &BackendContractRequirement::new("documents.renderer", "^2.0.0"),
            "renderer",
        )
        .is_empty());

    let incompatible = definition.compatibility_errors(
        &BackendContractRequirement::new("documents.renderer", "^3.0.0"),
        "renderer",
    );
    assert!(incompatible
        .iter()
        .any(|error| error.contains("does not accept target version")));

    let wrong_contract = definition.compatibility_errors(
        &BackendContractRequirement::new("documents.preview", "^2.0.0"),
        "renderer",
    );
    assert!(wrong_contract
        .iter()
        .any(|error| error.contains("does not match target contract")));
}

#[test]
fn provider_target_supports_direct_or_capability_shape() {
    let direct = ProviderTarget::new("plugmatica.customer", "customer.create.sections");
    assert!(direct.validation_errors("target").is_empty());
    assert_eq!(direct.direct_plugin(), Some("plugmatica.customer"));
    assert!(direct.target_capability().is_none());

    let capability = ProviderTarget::capability("customer.create.sections", true);
    assert!(capability.validation_errors("target").is_empty());
    assert_eq!(capability.direct_plugin(), None);
    assert!(capability
        .target_capability()
        .is_some_and(|target| target.required));

    let json = serde_json::to_value(&capability).expect("capability target should serialize");
    assert!(json.get("plugin").is_none());
    assert_eq!(json["provider"], "customer.create.sections");
    assert_eq!(json["capability"]["required"], true);
    let roundtrip: ProviderTarget =
        serde_json::from_value(json).expect("capability target should deserialize");
    assert_eq!(roundtrip, capability);
}

#[test]
fn operation_target_supports_direct_or_capability_shape() {
    let direct = BackendOperationTarget::new(
        "plugmatica.customer",
        BackendSurface::Command,
        "customer.create",
        "execute",
    );
    assert!(direct.validation_errors("target").is_empty());
    assert_eq!(direct.direct_plugin(), Some("plugmatica.customer"));
    assert!(direct.target_capability().is_none());

    let capability = BackendOperationTarget::capability(
        BackendSurface::Command,
        "customer.create",
        "execute",
        BackendContractRequirement::new("plugmatica.customer.create", "^1.0.0"),
        true,
    );
    assert!(capability.validation_errors("target").is_empty());
    assert_eq!(capability.direct_plugin(), None);
    assert!(capability
        .target_capability()
        .is_some_and(|target| target.required));

    let json =
        serde_json::to_value(&capability).expect("operation capability target should serialize");
    assert!(json.get("plugin").is_none());
    assert_eq!(json["surface"], "command");
    assert_eq!(json["key"], "customer.create");
    assert_eq!(json["capability"]["required"], true);
    assert_eq!(
        json["capability"]["contract"]["id"],
        "plugmatica.customer.create"
    );
    let roundtrip: BackendOperationTarget =
        serde_json::from_value(json).expect("operation capability target should deserialize");
    assert_eq!(roundtrip, capability);
}

#[test]
fn operation_target_rejects_missing_or_mixed_ownership_selector() {
    let missing = BackendOperationTarget {
        plugin: String::new(),
        capability: None,
        surface: BackendSurface::Command,
        key: "customer.create".to_string(),
        operation: "execute".to_string(),
    };
    assert!(missing
        .validation_errors("target")
        .iter()
        .any(|error| error.contains("exactly one of plugin or capability")));

    let mixed = BackendOperationTarget {
        plugin: "plugmatica.customer".to_string(),
        capability: Some(BackendOperationCapabilityTarget {
            required: true,
            contract: BackendContractRequirement::new("plugmatica.customer.create", "^1.0.0"),
        }),
        surface: BackendSurface::Command,
        key: "customer.create".to_string(),
        operation: "execute".to_string(),
    };
    assert!(mixed
        .validation_errors("target")
        .iter()
        .any(|error| error.contains("exactly one of plugin or capability")));
}

#[test]
fn provider_target_rejects_missing_or_mixed_ownership_selector() {
    let missing = ProviderTarget {
        plugin: String::new(),
        capability: None,
        provider: "renderer".to_string(),
    };
    assert!(missing
        .validation_errors("target")
        .iter()
        .any(|error| error.contains("exactly one of plugin or capability")));

    let mixed = ProviderTarget {
        plugin: "sample.target".to_string(),
        capability: Some(BackendCapabilityTarget { required: true }),
        provider: "renderer".to_string(),
    };
    assert!(mixed
        .validation_errors("target")
        .iter()
        .any(|error| error.contains("exactly one of plugin or capability")));
}

#[test]
fn callable_operation_contract_upgrade_preserves_identity_and_version_direction() {
    let callable = |version: Option<&str>| BackendCallableDescriptor {
        key: "customer.create".to_string(),
        handler: "customer.create".to_string(),
        access: AccessPolicy::public(),
        contract: version
            .map(|version| BackendContractDefinition::new("plugmatica.customer.create", version)),
    };

    let previous = PluginBackendDescriptor {
        commands: vec![callable(Some("1.2.0"))],
        ..Default::default()
    };
    let upgraded = PluginBackendDescriptor {
        commands: vec![callable(Some("1.3.0"))],
        ..Default::default()
    };
    assert!(upgraded.upgrade_errors_from(&previous).is_empty());

    let removed = PluginBackendDescriptor {
        commands: vec![callable(None)],
        ..Default::default()
    };
    assert!(removed
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("removed its public operation contract")));

    let downgraded = PluginBackendDescriptor {
        commands: vec![callable(Some("1.1.0"))],
        ..Default::default()
    };
    assert!(downgraded
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("contract version decreased")));
}

#[test]
fn workflow_visible_event_upgrade_requires_explicit_contract_evolution() {
    let event = |version: u32, fingerprint: &str, triggerable: bool| BackendEventDescriptor {
        key: "orders.created".into(),
        access: AccessPolicy::public(),
        title: "Order created".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        payload_schema: serde_json::json!({"type":"object"}),
        contract_version: version,
        contract_fingerprint: fingerprint.repeat(64),
        activity: None,
        workflow: WorkflowEventPolicy {
            triggerable,
            publishable: false,
            required_scopes: vec!["orders.read".into()],
        },
    };
    let previous = PluginBackendDescriptor {
        events: vec![event(1, "a", true)],
        ..Default::default()
    };

    let changed_without_version = PluginBackendDescriptor {
        events: vec![event(1, "b", true)],
        ..Default::default()
    };
    assert!(changed_without_version
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("contract changed without increasing contractVersion")));

    let versioned_change = PluginBackendDescriptor {
        events: vec![event(2, "b", true)],
        ..Default::default()
    };
    assert!(versioned_change.upgrade_errors_from(&previous).is_empty());

    let trigger_removed = PluginBackendDescriptor {
        events: vec![event(1, "a", false)],
        ..Default::default()
    };
    assert!(trigger_removed
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("removed its workflow-triggerable contract")));
}

#[test]
fn workflow_event_fingerprint_excludes_presentation_and_localization_metadata() {
    let mut event = BackendEventDescriptor {
        key: "orders.created".into(),
        access: AccessPolicy::public(),
        title: "Order created".into(),
        title_key: Some("workflow.event.ordersCreated.title".into()),
        description: "Raised after commit".into(),
        description_key: Some("workflow.event.ordersCreated.description".into()),
        payload_schema: serde_json::json!({
            "type":"object",
            "title":"Order payload",
            "x-plugmatica-title-key":"workflow.schema.order.title",
            "properties":{
                "orderPid":{
                    "type":"string",
                    "title":"Order ID",
                    "description":"Opaque order identifier",
                    "x-plugmatica-title-key":"workflow.field.orderPid",
                    "x-plugmatica-description-key":"workflow.field.orderPid.description"
                }
            },
            "required":["orderPid"]
        }),
        contract_version: 1,
        contract_fingerprint: String::new(),
        activity: None,
        workflow: WorkflowEventPolicy {
            triggerable: true,
            publishable: false,
            required_scopes: vec!["orders.read".into()],
        },
    };
    let fingerprint = event.generated_contract_fingerprint();

    event.title = "Created order".into();
    event.title_key = Some("workflow.event.ordersCreated.renamed".into());
    event.description = "Different help copy".into();
    event.description_key = None;
    event.payload_schema["title"] = serde_json::json!("Localized payload");
    event.payload_schema["properties"]["orderPid"]["description"] =
        serde_json::json!("Localized field help");
    event.payload_schema["properties"]["orderPid"]["x-plugmatica-title-key"] =
        serde_json::json!("workflow.field.orderPid.renamed");
    assert_eq!(fingerprint, event.generated_contract_fingerprint());

    event.payload_schema["properties"]["orderPid"]["minLength"] = serde_json::json!(1);
    assert_ne!(fingerprint, event.generated_contract_fingerprint());
}

#[test]
fn provider_contract_upgrade_preserves_identity_and_cardinality() {
    let previous = PluginBackendDescriptor {
        provider_points: vec![provider_point(
            "renderer",
            "documents.renderer",
            "1.0.0",
            false,
        )],
        ..Default::default()
    };
    let candidate = PluginBackendDescriptor {
        provider_points: vec![provider_point(
            "renderer",
            "documents.renderer.v2",
            "2.0.0",
            true,
        )],
        ..Default::default()
    };

    let errors = candidate.upgrade_errors_from(&previous);
    assert!(errors
        .iter()
        .any(|error| error.contains("changed contract id")));
    assert!(errors
        .iter()
        .any(|error| error.contains("changed cardinality")));
}

#[test]
fn provider_contract_version_cannot_move_backwards() {
    let previous = PluginBackendDescriptor {
        provider_points: vec![provider_point(
            "renderer",
            "documents.renderer",
            "2.1.0",
            false,
        )],
        ..Default::default()
    };
    let candidate = PluginBackendDescriptor {
        provider_points: vec![provider_point(
            "renderer",
            "documents.renderer",
            "2.0.0",
            false,
        )],
        ..Default::default()
    };

    assert!(candidate
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("version decreased")));
}
fn field(name: &str, nullable: bool) -> EntityFieldDescriptor {
    EntityFieldDescriptor {
        name: name.to_string(),
        rename_from: None,
        migration: None,
        creation_default: None,
        kind: EntityFieldKind::String,
        entity_ref: None,
        nullable,
        id: false,
        indexed: false,
        access: EntityFieldAccess::default(),
    }
}

fn entity(fields: Vec<EntityFieldDescriptor>) -> EntityDescriptor {
    EntityDescriptor {
        key: "customer".to_string(),
        schema_version: 1,
        fields,
        ..Default::default()
    }
}

#[test]
fn current_contract_rejects_entity_ref_without_target_metadata() {
    let mut relationship = field("customer", false);
    relationship.kind = EntityFieldKind::EntityRef;
    let descriptor = PluginBackendDescriptor {
        entities: vec![entity(vec![field("id", false), relationship])],
        ..Default::default()
    };

    assert!(descriptor
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("must declare target metadata")));
}

#[test]
fn upgrade_rejects_entity_ref_target_change() {
    let mut previous_ref = field("customer", false);
    previous_ref.kind = EntityFieldKind::EntityRef;
    previous_ref.entity_ref = Some(crate::EntityRefTarget::new(
        "plugmatica.customer",
        "Customer",
    ));
    let mut candidate_ref = previous_ref.clone();
    candidate_ref.entity_ref = Some(crate::EntityRefTarget::new(
        "plugmatica.customer",
        "CustomerContact",
    ));
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![previous_ref])],
        ..Default::default()
    };
    let candidate = PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            fields: vec![candidate_ref],
            ..entity(Vec::new())
        }],
        ..Default::default()
    };

    assert!(candidate
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("changes its EntityRef target")));
}

#[test]
fn upgrade_requires_explicit_field_removal() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("testing", true)])],
        ..Default::default()
    };
    let candidate = PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            ..entity(Vec::new())
        }],
        ..Default::default()
    };

    let errors = candidate.upgrade_errors_from(&previous);
    assert!(errors
        .iter()
        .any(|error| error.contains("removed_field='testing'")));
}

#[test]
fn explicit_field_removal_is_non_destructive_contract_evolution() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("testing", true)])],
        ..Default::default()
    };
    let candidate = PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            removed_fields: vec![EntityRemovedFieldDescriptor {
                name: "testing".to_string(),
            }],
            ..entity(Vec::new())
        }],
        ..Default::default()
    };

    assert!(candidate.upgrade_errors_from(&previous).is_empty());
}

#[test]
fn identical_transition_descriptor_is_idempotent() {
    let mut renamed = field("tax_number", true);
    renamed.rename_from = Some("vat_number".to_string());
    let descriptor = PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            removed_fields: vec![EntityRemovedFieldDescriptor {
                name: "legacy_code".to_string(),
            }],
            ..entity(vec![renamed])
        }],
        ..Default::default()
    };

    assert!(descriptor.upgrade_errors_from(&descriptor).is_empty());
}

#[test]
fn current_contract_rejects_rename_when_old_name_is_still_active() {
    let mut renamed = field("devs", true);
    renamed.rename_from = Some("testing".to_string());
    let descriptor = PluginBackendDescriptor {
        entities: vec![entity(vec![field("testing", true), renamed])],
        ..Default::default()
    };

    let errors = descriptor.current_contract_errors();
    assert!(errors
        .iter()
        .any(|error| error.contains("still exists as an active field")));
}

#[test]
fn rename_is_explicit_for_the_transition_release() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("vat_number", true)])],
        ..Default::default()
    };
    let mut renamed = field("tax_number", true);
    renamed.rename_from = Some("vat_number".to_string());
    let candidate = PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            ..entity(vec![renamed])
        }],
        ..Default::default()
    };

    assert!(candidate.upgrade_errors_from(&previous).is_empty());
}

#[test]
fn route_resolution_prefers_static_route_over_parameter_route() {
    let descriptor = PluginBackendDescriptor {
        routes: vec![
            route("GET", "/records/{id}", "record:get"),
            route("GET", "/records/search", "record:search"),
        ],
        ..Default::default()
    };

    let BackendRouteResolution::Matched(route) = descriptor
        .resolve_http_route("GET", "/records/search")
        .expect("route resolution")
    else {
        panic!("expected a matched route");
    };

    assert_eq!(route.handler, "record:search");
}

#[test]
fn route_resolution_reports_allowed_methods_once() {
    let descriptor = PluginBackendDescriptor {
        routes: vec![
            route("GET", "/records/{id}", "record:get"),
            route("PUT", "/records/{id}", "record:put"),
        ],
        ..Default::default()
    };

    let resolution = descriptor
        .resolve_http_route("POST", "/records/123")
        .expect("route resolution");

    assert_eq!(
        resolution,
        BackendRouteResolution::MethodNotAllowed {
            allowed: vec!["GET".to_string(), "PUT".to_string()]
        }
    );
}

#[test]
fn oauth_credentials_require_plugin_owned_secret_json_declarations() {
    use crate::{
        ConfigurationProtection, ConfigurationScopePolicy, ConfigurationValueType,
        ConfigurationVariableDescriptor, ConnectionTypeDescriptor, OAuthApplicationDescriptor,
    };
    let key = "plugmatica.test:oauth.credentials";
    let descriptor = ConnectionTypeDescriptor {
        key: "plugmatica.test:oauth".into(),
        title: "Test OAuth".into(),
        description: String::new(),
        transport: "oauth".into(),
        capabilities: vec![],
        catalogue: None,
        config_schema: serde_json::json!({"type":"object"}),
        secret_schema: serde_json::json!({"type":"object"}),
        oauth_application: Some(OAuthApplicationDescriptor {
            credentials_variable: key.into(),
            region_variables: Default::default(),
            region_discovery: None,
            region_policies: std::collections::BTreeMap::from([(
                "default".into(),
                crate::OAuthRegionPolicyDescriptor {
                    authorization_url: "https://auth.example.com/authorize".into(),
                    token_url: "https://auth.example.com/token".into(),
                    resource_origin: "https://api.example.com".into(),
                    authorization_scheme: "Bearer".into(),
                    scopes: vec!["email.read".into()],
                    scope_separator: " ".into(),
                    token_parameter_location: "form".into(),
                    authorization_params: Default::default(),
                },
            )]),
        }),
        health_test: None,
        reconnect: None,
    };
    let bundle = ConfigurationVariableDescriptor {
        key: key.into(),
        title: "OAuth credentials".into(),
        description: String::new(),
        value_type: ConfigurationValueType::Json,
        protection: ConfigurationProtection::Secret,
        required: false,
        scope_policy: ConfigurationScopePolicy::ScopeOrPlatform,
    };
    let previous = PluginBackendDescriptor {
        connection_types: vec![descriptor],
        configuration_variables: vec![bundle.clone()],
        ..Default::default()
    };
    assert!(previous.current_contract_errors().is_empty());
    let unsafe_downgrade = PluginBackendDescriptor {
        configuration_variables: vec![ConfigurationVariableDescriptor {
            protection: ConfigurationProtection::Ordinary,
            ..bundle.clone()
        }],
        ..previous.clone()
    };
    assert!(unsafe_downgrade
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("requires an owned secret JSON")));
    assert!(unsafe_downgrade
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("cannot change protection")));
    let wrong_shape = PluginBackendDescriptor {
        configuration_variables: vec![ConfigurationVariableDescriptor {
            value_type: ConfigurationValueType::String,
            ..bundle
        }],
        ..previous
    };
    assert!(wrong_shape
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("requires an owned secret JSON")));
}

#[test]
fn configuration_variable_secret_protection_is_immutable_during_upgrade() {
    use crate::{ConfigurationProtection, ConfigurationValueType, ConfigurationVariableDescriptor};
    let secret = ConfigurationVariableDescriptor {
        key: "plugmatica.email-zoho:oauth.client-id".into(),
        title: "Client ID".into(),
        description: String::new(),
        value_type: ConfigurationValueType::String,
        protection: ConfigurationProtection::Secret,
        required: true,
        scope_policy: Default::default(),
    };
    let previous = PluginBackendDescriptor {
        configuration_variables: vec![secret.clone()],
        ..Default::default()
    };
    let downgraded = PluginBackendDescriptor {
        configuration_variables: vec![ConfigurationVariableDescriptor {
            protection: ConfigurationProtection::Ordinary,
            ..secret.clone()
        }],
        ..Default::default()
    };
    assert!(downgraded
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("cannot change protection")));
    let wrong_type = PluginBackendDescriptor {
        configuration_variables: vec![ConfigurationVariableDescriptor {
            value_type: ConfigurationValueType::Url,
            ..secret.clone()
        }],
        ..Default::default()
    };
    assert!(wrong_type
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("cannot change valueType")));
    let compatible = PluginBackendDescriptor {
        configuration_variables: vec![ConfigurationVariableDescriptor {
            title: "OAuth Client Identifier".into(),
            ..secret
        }],
        ..Default::default()
    };
    assert!(compatible.upgrade_errors_from(&previous).is_empty());
}

#[test]
fn event_activity_requires_public_safe_contract_and_does_not_change_legacy_fingerprint() {
    let mut event = BackendEventDescriptor {
        key: "support.opened".into(),
        access: AccessPolicy::public(),
        title: "Support opened".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        payload_schema: serde_json::json!({"type":"object","properties":{"subjects":{"type":"array","items":{"type":"object"}}},"required":["subjects"]}),
        contract_version: 1,
        contract_fingerprint: String::new(),
        workflow: WorkflowEventPolicy::default(),
        activity: None,
    };
    let old = event.generated_contract_fingerprint();
    event.activity = Some(crate::ActivityEventOptIn {
        version: 1,
        subjects_field: "subjects".into(),
    });
    assert_ne!(old, event.generated_contract_fingerprint());
    event.contract_fingerprint = event.generated_contract_fingerprint();
    assert!(PluginBackendDescriptor {
        events: vec![event.clone()],
        ..Default::default()
    }
    .current_contract_errors()
    .is_empty());
    let mut missing_subject_contract = event.clone();
    missing_subject_contract.payload_schema = serde_json::json!({"type":"object"});
    missing_subject_contract.contract_fingerprint =
        missing_subject_contract.generated_contract_fingerprint();
    assert!(PluginBackendDescriptor {
        events: vec![missing_subject_contract],
        ..Default::default()
    }
    .current_contract_errors()
    .iter()
    .any(|error| error.contains("required array payload property")));
    event.access = AccessPolicy::internal();
    assert!(PluginBackendDescriptor {
        events: vec![event],
        ..Default::default()
    }
    .current_contract_errors()
    .iter()
    .any(|error| error.contains("public event visibility")));
}

fn migration_descriptor(fields: Vec<EntityFieldDescriptor>) -> PluginBackendDescriptor {
    PluginBackendDescriptor {
        entities: vec![EntityDescriptor {
            schema_version: 2,
            ..entity(fields)
        }],
        ..Default::default()
    }
}

#[test]
fn legacy_field_descriptor_serialization_is_unchanged() {
    let original = field("sku", false);
    let encoded = serde_json::to_value(&original).unwrap();
    assert!(encoded.get("migration").is_none());
    assert!(encoded.get("creationDefault").is_none());
    assert_eq!(
        serde_json::from_value::<EntityFieldDescriptor>(encoded).unwrap(),
        original
    );
}

#[test]
fn migration_declarations_are_typed_and_closed() {
    use serde_json::json;

    for (kind, value) in [
        (EntityFieldKind::String, json!("unknown")),
        (EntityFieldKind::Integer, json!(-42)),
        (EntityFieldKind::Boolean, json!(false)),
    ] {
        let migration = serde_json::from_value::<EntityFieldMigration>(json!({
            "kind": "constant", "value": value.clone()
        }))
        .unwrap();
        let mut target = field("newField", false);
        target.kind = kind;
        target.migration = Some(migration.clone());
        assert!(migration_descriptor(vec![target])
            .current_contract_errors()
            .is_empty());
        assert_eq!(
            serde_json::to_value(migration).unwrap(),
            json!({"kind": "constant", "value": value})
        );
    }
    for invalid in [
        json!({"kind": "constant", "value": null}),
        json!({"kind": "constant", "value": 1.25}),
        json!({"kind": "constant", "value": {"sql": "SELECT 1"}}),
        json!({"kind": "constant", "value": [1]}),
        json!({"kind": "constant", "value": 18446744073709551615_u64}),
        json!({"kind": "copy", "field": "sku", "expression": "anything"}),
        json!({"kind": "expression", "value": "sku"}),
    ] {
        assert!(serde_json::from_value::<EntityFieldMigration>(invalid).is_err());
    }
}

#[test]
fn migration_rejects_incompatible_target_fields_and_constants() {
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("legacy".to_owned()),
    });
    assert!(migration_descriptor(vec![target.clone()])
        .current_contract_errors()
        .is_empty());

    let mut nullable = target.clone();
    nullable.nullable = true;
    let mut secret = target.clone();
    secret.access.sensitivity = FieldSensitivity::Secret;
    let mut sensitive = target.clone();
    sensitive.access.sensitivity = FieldSensitivity::Sensitive;
    let mut capability = target.clone();
    capability.access.read_capability = Some("private.read".to_owned());
    let mut renamed = target.clone();
    renamed.rename_from = Some("oldBarcode".to_owned());
    let mut id = target.clone();
    id.id = true;
    let mut wrong_type = target.clone();
    wrong_type.kind = EntityFieldKind::Integer;
    let mut oversized = target.clone();
    oversized.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("x".repeat(65_537)),
    });
    let mut nul = target.clone();
    nul.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("x\0y".to_owned()),
    });
    for invalid in [
        nullable, secret, sensitive, capability, renamed, id, wrong_type, oversized, nul,
    ] {
        assert!(migration_descriptor(vec![invalid])
            .current_contract_errors()
            .iter()
            .any(|error| error.contains("migration")));
    }
    let mut initial = migration_descriptor(vec![target]);
    initial.entities[0].schema_version = 1;
    assert!(initial
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("schema version 2")));
}

#[test]
fn field_copy_requires_an_existing_ordinary_required_source() {
    let source = field("sku", false);
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Copy {
        field: "sku".to_owned(),
    });
    let candidate = migration_descriptor(vec![source.clone(), target.clone()]);
    assert!(candidate.current_contract_errors().is_empty());

    let mut nullable = source.clone();
    nullable.nullable = true;
    let mut sensitive = source.clone();
    sensitive.access.sensitivity = FieldSensitivity::Sensitive;
    let mut renamed = source.clone();
    renamed.rename_from = Some("oldSku".to_owned());
    let mut wrong_kind = source.clone();
    wrong_kind.kind = EntityFieldKind::Integer;
    let mut chained = source.clone();
    chained.migration = Some(EntityFieldMigration::Copy {
        field: "barcode".to_owned(),
    });
    for invalid in [nullable, sensitive, renamed, wrong_kind, chained] {
        assert!(migration_descriptor(vec![invalid, target.clone()])
            .current_contract_errors()
            .iter()
            .any(|error| error.contains("source 'sku'")));
    }
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("barcode", true)])],
        ..Default::default()
    };
    assert!(candidate
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("previous schema")));
    assert!(migration_descriptor(vec![target])
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("source 'sku'")));
}

#[test]
fn migration_markers_cannot_be_added_to_an_unchanged_required_field() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("barcode", false)])],
        ..Default::default()
    };
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("legacy".to_owned()),
    });
    assert!(migration_descriptor(vec![target])
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("must introduce a required field")));
}

#[test]
fn migration_declarations_allow_only_validated_upgrade_transitions() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("barcode", true)])],
        ..Default::default()
    };
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("legacy".to_owned()),
    });
    let candidate = migration_descriptor(vec![target.clone()]);
    assert!(candidate.upgrade_errors_from(&previous).is_empty());
    let mut skipped = candidate.clone();
    skipped.entities[0].schema_version = 3;
    assert!(!skipped.upgrade_errors_from(&previous).is_empty());
    target.migration = None;
    assert!(migration_descriptor(vec![target])
        .upgrade_errors_from(&previous)
        .iter()
        .any(|error| error.contains("changes from nullable to required")));
}

#[test]
fn required_field_copy_migration_requires_previous_unrestricted_source() {
    let source = field("sku", false);
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Copy { field: "sku".into() });
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![source.clone()])],
        ..Default::default()
    };
    let candidate = migration_descriptor(vec![source, target]);
    assert!(candidate.upgrade_errors_from(&previous).is_empty());
    let mut restricted = previous.clone();
    restricted.entities[0].fields[0].access.read_capability = Some("private.read".into());
    assert!(candidate.upgrade_errors_from(&restricted).iter().any(|error| error.contains("previous schema")));
}

#[test]
fn augmentation_backfills_are_not_supported() {
    let mut target = field("barcode", false);
    target.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("legacy".to_owned()),
    });
    let descriptor = PluginBackendDescriptor {
        entity_augmentations: vec![EntityAugmentationDescriptor {
            key: "stock.analytics".to_owned(),
            schema_version: 2,
            target: EntityAugmentationTarget::Entity {
                plugin: "example.stock".to_owned(),
                entity: "stock_item".to_owned(),
            },
            fields: vec![target],
            removed_fields: vec![],
        }],
        ..Default::default()
    };
    assert!(descriptor
        .current_contract_errors()
        .iter()
        .any(|error| error.contains("does not support field backfills")));
}


#[test]
fn creation_defaults_are_typed_and_independent_of_backfills() {
    use serde_json::json;

    for (kind, value) in [
        (EntityFieldKind::String, json!("available")),
        (EntityFieldKind::Integer, json!(-42)),
        (EntityFieldKind::Boolean, json!(false)),
    ] {
        let default = serde_json::from_value::<EntityFieldDefault>(json!({
            "kind": "constant", "value": value.clone()
        })).unwrap();
        let mut target = field("newField", false);
        target.kind = kind;
        target.creation_default = Some(default.clone());
        let descriptor = PluginBackendDescriptor {
            entities: vec![entity(vec![target])],
            ..Default::default()
        };
        assert!(descriptor.current_contract_errors().is_empty());
        assert_eq!(serde_json::to_value(default).unwrap(), json!({"kind": "constant", "value": value}));
    }
    for invalid in [
        json!({"kind": "constant", "value": null}),
        json!({"kind": "constant", "value": 1.25}),
        json!({"kind": "constant", "value": {"expression": "sku"}}),
        json!({"kind": "copy", "field": "sku", "expression": "sku"}),
        json!({"kind": "function", "value": "generate"}),
    ] {
        assert!(serde_json::from_value::<EntityFieldDefault>(invalid).is_err());
    }

    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("barcode", true)])],
        ..Default::default()
    };
    let mut target = field("barcode", false);
    target.creation_default = Some(EntityFieldDefault::Constant {
        value: EntityMigrationValue::String("new".into()),
    });
    let candidate = migration_descriptor(vec![target.clone()]);
    assert!(candidate.upgrade_errors_from(&previous).iter().any(|error| error.contains("changes from nullable to required")));
    target.migration = Some(EntityFieldMigration::Constant {
        value: EntityMigrationValue::String("legacy".into()),
    });
    assert!(migration_descriptor(vec![target]).upgrade_errors_from(&previous).is_empty());
}

#[test]
fn creation_default_copy_requires_an_explicit_normal_scalar_source() {
    let source = field("sku", false);
    let mut target = field("barcode", false);
    target.creation_default = Some(EntityFieldDefault::Copy { field: "sku".into() });
    assert!(migration_descriptor(vec![source.clone(), target.clone()]).current_contract_errors().is_empty());
    let mut invalid_sources = Vec::new();
    let mut restricted = source.clone();
    restricted.access.read_capability = Some("private.read".into());
    invalid_sources.push(restricted);
    let mut secret = source.clone();
    secret.access.sensitivity = FieldSensitivity::Secret;
    invalid_sources.push(secret);
    let mut sensitive = source.clone();
    sensitive.access.sensitivity = FieldSensitivity::Sensitive;
    invalid_sources.push(sensitive);
    let mut nullable = source.clone();
    nullable.nullable = true;
    invalid_sources.push(nullable);
    let mut wrong_kind = source.clone();
    wrong_kind.kind = EntityFieldKind::Boolean;
    invalid_sources.push(wrong_kind);
    let mut chained = source.clone();
    chained.creation_default = Some(EntityFieldDefault::Copy { field: "barcode".into() });
    invalid_sources.push(chained);
    for invalid in invalid_sources {
        assert!(migration_descriptor(vec![invalid, target.clone()]).current_contract_errors().iter().any(|error| error.contains("creation default")));
    }
    assert!(migration_descriptor(vec![target.clone()]).current_contract_errors().iter().any(|error| error.contains("creation default")));
    target.access.write_capability = Some("private.write".into());
    assert!(migration_descriptor(vec![source, target]).current_contract_errors().iter().any(|error| error.contains("creation default")));
}

#[test]
fn creation_default_contract_changes_require_a_schema_increment() {
    let previous = PluginBackendDescriptor {
        entities: vec![entity(vec![field("status", false)])],
        ..Default::default()
    };
    let mut candidate = previous.clone();
    candidate.entities[0].fields[0].creation_default = Some(EntityFieldDefault::Constant {
        value: EntityMigrationValue::String("available".into()),
    });
    assert!(candidate.upgrade_errors_from(&previous).iter().any(|error| error.contains("schemaVersion did not increase")));
    candidate.entities[0].schema_version += 1;
    assert!(candidate.upgrade_errors_from(&previous).is_empty());
    let mut changed = candidate.clone();
    changed.entities[0].fields[0].creation_default = None;
    assert!(!changed.upgrade_errors_from(&candidate).is_empty());
    changed.entities[0].schema_version += 1;
    assert!(changed.upgrade_errors_from(&candidate).is_empty());
}


#[test]
fn creation_defaults_reject_nonordinary_targets_and_augmentations() {
    let mut target = field("status", false);
    target.creation_default = Some(EntityFieldDefault::Constant {
        value: EntityMigrationValue::String("available".into()),
    });
    let mut nullable = target.clone();
    nullable.nullable = true;
    let mut wrong_kind = target.clone();
    wrong_kind.kind = EntityFieldKind::Boolean;
    let mut sensitive = target.clone();
    sensitive.access.sensitivity = FieldSensitivity::Sensitive;
    let mut secret = target.clone();
    secret.access.sensitivity = FieldSensitivity::Secret;
    let mut oversized = target.clone();
    oversized.creation_default = Some(EntityFieldDefault::Constant {
        value: EntityMigrationValue::String("x".repeat(65_537)),
    });
    let mut nul = target.clone();
    nul.creation_default = Some(EntityFieldDefault::Constant {
        value: EntityMigrationValue::String("x\0y".into()),
    });
    for invalid in [nullable, wrong_kind, sensitive, secret, oversized, nul] {
        assert!(migration_descriptor(vec![invalid]).current_contract_errors().iter().any(|error| error.contains("creation default")));
    }
    let descriptor = PluginBackendDescriptor {
        entity_augmentations: vec![EntityAugmentationDescriptor {
            key: "stock.analytics".into(),
            schema_version: 2,
            target: EntityAugmentationTarget::Entity {
                plugin: "example.stock".into(),
                entity: "stock_item".into(),
            },
            fields: vec![target],
            removed_fields: vec![],
        }],
        ..Default::default()
    };
    assert!(descriptor.current_contract_errors().iter().any(|error| error.contains("does not support creation defaults")));
}
