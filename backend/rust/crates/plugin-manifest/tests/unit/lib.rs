use super::*;
use serde_json::json;

fn home_manifest() -> Value {
    let mut manifest = json!({
        "manifestVersion": PLUGIN_MANIFEST_VERSION,
        "protocolVersion": PLUGIN_PROTOCOL_VERSION,
        "key": "plugmatica.home",
        "name": "Home",
        "version": "0.1.0",
        "description": "Platform home.",
        "author": "Plugmatica",
        "dependencies": { "plugins": [] },
        "shell": {
            "apps": [{
                "key": "plugmatica.home",
                "label": "Home",
                "path": "/home",
                "pinned": true,
                "order": 100,
                "permissions": ["read"],
                "layout": "default",
                "navigation": []
            }],
            "navigation": [],
            "pages": [{
                "key": "plugmatica.home.index",
                "appKey": "plugmatica.home",
                "path": "/home",
                "module": "./HomePage",
                "layout": "default"
            }]
        },
        "frontend": {
            "entryPoint": "frontend/remoteEntry.js",
            "moduleName": "plugmatica_home",
            "exposes": ["./HomePage"],
            "styles": [],
            "extensionSurfaces": [{
                "key": "dashboard.main",
                "surface": "slot_container",
                "contract": {
                    "id": "plugmatica.ui.slot-container",
                    "version": "1.0.0"
                },
                "points": [{
                    "key": "content",
                    "multiple": true
                }],
                "operations": [],
                "metadata": {}
            }, {
                "key": "refresh",
                "surface": "action",
                "contract": {
                    "id": "plugmatica.ui.action",
                    "version": "1.0.0"
                },
                "points": [
                    { "key": "content.before", "multiple": true },
                    { "key": "content.after", "multiple": true }
                ],
                "operations": ["click"],
                "metadata": {}
            }],
            "extensionEvents": [],
            "extensionProviders": [],
            "extensions": []
        },
        "backend": {
            "entryPoint": "backend/plugmatica_home.wasm",
            "capabilities": [{
                "type": "object_read",
                "resource": "plugins",
                "operations": ["list", "get"]
            }]
        },
        "permissions": []
    });
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        routes: vec![plugmatica_protocol::BackendRouteDescriptor {
            method: "GET".to_string(),
            path: "/summary".to_string(),
            handler: "route:GET:/summary".to_string(),
            access: plugmatica_protocol::AccessPolicy::public(),
        }],
        ..Default::default()
    })
    .expect("serialize backend descriptor");
    manifest
}

fn sample_manifest() -> Value {
    json!({
        "manifestVersion": PLUGIN_MANIFEST_VERSION,
        "protocolVersion": PLUGIN_PROTOCOL_VERSION,
        "key": "plugmatica.home.sample",
        "name": "Home Sample Extension",
        "version": "0.1.0",
        "description": "POC plugin extending the Plugmatica Home dashboard.",
        "author": "Plugmatica",
        "dependencies": {
            "plugins": [{
                "key": "plugmatica.home",
                "version": ">=0.1.0, <0.2.0",
                "required": true
            }]
        },
        "shell": {
            "apps": [],
            "navigation": [],
            "pages": []
        },
        "frontend": {
            "entryPoint": "frontend/remoteEntry.js",
            "moduleName": "plugmatica_home_sample",
            "exposes": [
                "./HomeDashboardCard",
                "./HomeRefreshHook"
            ],
            "styles": [],
            "extensionSurfaces": [],
            "extensionEvents": [],
            "extensionProviders": [],
            "extensions": [{
                "kind": "ui",
                "key": "dashboard-card",
                "target": {
                    "plugin": "plugmatica.home",
                    "surface": "slot_container",
                    "key": "dashboard.main",
                    "point": "content"
                },
                "module": "./HomeDashboardCard",
                "order": 100,
                "contract": {
                    "id": "plugmatica.ui.slot-container",
                    "version": "^1.0.0"
                },
                "label": "Sample Home extension",
                "metadata": {}
            }, {
                "kind": "operation_hook",
                "key": "refresh-enricher",
                "target": {
                    "plugin": "plugmatica.home",
                    "surface": "action",
                    "key": "refresh",
                    "operation": "click"
                },
                "phases": ["before", "after"],
                "module": "./HomeRefreshHook",
                "order": 100,
                "contract": {
                    "id": "plugmatica.ui.action",
                    "version": "^1.0.0"
                },
                "metadata": {}
            }]
        },
        "permissions": []
    })
}

fn backend_provider_manifest(definition_version: &str, requirement_version: &str) -> Value {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        provider_points: vec![plugmatica_protocol::ProviderPointDescriptor {
            key: "summary.renderer".to_string(),
            contract: BackendContractDefinition::new(
                "plugmatica.summary-renderer",
                definition_version,
            ),
            access: AccessPolicy::public(),
            multiple: false,
        }],
        provider_contributions: vec![plugmatica_protocol::ProviderContributionDescriptor {
            key: "summary.renderer.default".to_string(),
            target: plugmatica_protocol::ProviderTarget::new("plugmatica.home", "summary.renderer"),
            contract: BackendContractRequirement::new(
                "plugmatica.summary-renderer",
                requirement_version,
            ),
            handler: "summary.renderer.default".to_string(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize provider descriptor");
    manifest
}

#[test]
fn parses_home_manifest() {
    PluginManifest::parse(home_manifest()).expect("home manifest should parse");
}

fn sftp_connection_type() -> plugmatica_protocol::ConnectionTypeDescriptor {
    plugmatica_protocol::ConnectionTypeDescriptor {
        key: "plugmatica.home:sftp".into(),
        title: "Home SFTP".into(),
        description: "Pinned SFTP connection".into(),
        catalogue: None,
        transport: "sftp".into(),
        capabilities: vec![],
        config_schema: json!({
            "type":"object",
            "properties":{
                "host":{"type":"string"},
                "username":{"type":"string"},
                "hostKeySha256":{"type":"string"}
            },
            "required":["host","username","hostKeySha256"],
            "additionalProperties":false
        }),
        secret_schema: json!({
            "type":"object",
            "properties":{"password":{"type":"string"}},
            "additionalProperties":false
        }),
        oauth_application: None,
        health_test: None,
        reconnect: None,
    }
}

#[test]
fn backend_connection_type_projection_must_match_descriptor_schema() {
    let mut manifest = home_manifest();
    let descriptor = sftp_connection_type();
    let mut backend: PluginBackendDescriptor =
        serde_json::from_value(manifest["backend"]["descriptor"].clone())
            .expect("backend descriptor");
    backend.connection_types = vec![descriptor.clone()];
    manifest["backend"]["descriptor"] =
        serde_json::to_value(backend).expect("serialize backend descriptor");
    manifest["connectionTypes"] =
        serde_json::to_value(vec![descriptor.clone()]).expect("serialize connection type");

    PluginManifest::parse(manifest.clone()).expect("matching projection should parse");

    manifest["connectionTypes"][0]["configSchema"]["properties"]
        .as_object_mut()
        .expect("connection config properties")
        .remove("hostKeySha256");
    let error = PluginManifest::parse(manifest)
        .expect_err("stale connection type projection must be rejected");
    assert!(
        error
            .to_string()
            .contains("must exactly match the backend descriptor projection")
    );
}

#[test]
fn parses_guest_surface_with_declared_actor_capabilities() {
    let mut manifest = home_manifest();
    manifest["permissions"] = json!(["laundry.services.list", "laundry.checkin.create"]);
    manifest["shell"]["guestSurfaces"] = json!([{
        "key": "self-checkin",
        "pageKey": "plugmatica.home.index",
        "capabilities": ["laundry.services.list", "laundry.checkin.create"],
        "modes": ["public", "kiosk"]
    }]);

    let parsed = PluginManifest::parse(manifest).expect("guest surface should parse");
    let surface = parsed.shell.guest_surfaces.first().expect("guest surface");
    assert_eq!(surface.key, "self-checkin");
    assert_eq!(surface.page_key, "plugmatica.home.index");
    assert_eq!(
        surface.modes,
        vec![ShellGuestMode::Public, ShellGuestMode::Kiosk]
    );
}

#[test]
fn rejects_guest_surface_capability_not_declared_by_plugin() {
    let mut manifest = home_manifest();
    manifest["permissions"] = json!(["laundry.services.list"]);
    manifest["shell"]["guestSurfaces"] = json!([{
        "key": "self-checkin",
        "pageKey": "plugmatica.home.index",
        "capabilities": ["laundry.checkin.create"],
        "modes": ["public"]
    }]);

    let error = PluginManifest::parse(manifest)
        .expect_err("guest capability outside manifest permissions must fail");
    assert!(error.to_string().contains("manifest.permissions"));
}

#[test]
fn rejects_guest_surface_without_supported_mode() {
    let mut manifest = home_manifest();
    manifest["shell"]["guestSurfaces"] = json!([{
        "key": "self-checkin",
        "pageKey": "plugmatica.home.index",
        "capabilities": [],
        "modes": []
    }]);

    let error =
        PluginManifest::parse(manifest).expect_err("guest surface without a mode must fail");
    assert!(error.to_string().contains("modes"));
}

#[test]
fn parses_extension_surface_owner_anchor_metadata() {
    let mut manifest = home_manifest();
    manifest["frontend"]["extensionSurfaces"][0]["points"][0]["ownerAnchors"] =
        json!(["summary", "growth"]);
    manifest["frontend"]["extensionSurfaces"][0]["points"][0]["ownerAnchorsComplete"] = json!(true);

    let parsed = PluginManifest::parse(manifest)
        .expect("extension surface owner-anchor metadata should deserialize");
    let point = &parsed
        .frontend
        .as_ref()
        .expect("frontend manifest")
        .extension_surfaces[0]
        .points[0];

    assert_eq!(point.owner_anchors, vec!["summary", "growth"]);
    assert!(point.owner_anchors_complete);
}

#[test]
fn rejects_duplicate_extension_surface_owner_anchors() {
    let mut manifest = home_manifest();
    manifest["frontend"]["extensionSurfaces"][0]["points"][0]["ownerAnchors"] =
        json!(["summary", "summary"]);

    let error =
        PluginManifest::parse(manifest).expect_err("duplicate owner anchors should be rejected");
    assert!(error.contains("ownerAnchors contains duplicate key 'summary'"));
}

#[test]
fn parses_operation_scoped_object_capabilities() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "object_read",
        "resource": "plugins",
        "operations": ["list", "get"]
    }, {
        "type": "object_write",
        "resource": "runtime",
        "operations": ["refresh"]
    }]);

    let parsed =
        PluginManifest::parse(manifest).expect("operation-scoped object capabilities should parse");
    let backend = parsed.backend.expect("backend");
    let capabilities = &backend.capabilities;

    assert!(matches!(
        &capabilities[0],
        PluginCapability::ObjectRead { resource, operations }
            if resource == "plugins"
                && operations.len() == 2
                && operations[0] == "list"
                && operations[1] == "get"
    ));
    assert!(matches!(
        &capabilities[1],
        PluginCapability::ObjectWrite { resource, operations }
            if resource == "runtime"
                && operations.len() == 1
                && operations[0] == "refresh"
    ));
}

#[test]
fn parses_operation_scoped_plugin_storage_capability() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "storage",
        "scope": "plugin",
        "operations": ["create", "read", "write", "commit", "delete"]
    }]);

    let parsed =
        PluginManifest::parse(manifest).expect("operation-scoped storage capability should parse");
    let backend = parsed.backend.expect("backend");
    assert!(matches!(
        &backend.capabilities[0],
        PluginCapability::Storage { scope, operations }
            if *scope == StorageScope::Plugin
                && operations.as_slice() == [
                    StorageOperation::Create,
                    StorageOperation::Read,
                    StorageOperation::Write,
                    StorageOperation::Commit,
                    StorageOperation::Delete,
                ]
    ));
}

#[test]
fn validates_and_normalizes_workflow_capability_identity() {
    let mut invalid = home_manifest();
    invalid["backend"]["capabilities"] = json!([{
        "type": "workflow_execute",
        "workflow": "documents//reindex"
    }]);
    let error = PluginManifest::parse(invalid).expect_err("workflow key must be structural");
    assert!(error.contains("workflow key may only contain"));

    let mut duplicate = home_manifest();
    duplicate["backend"]["capabilities"] = json!([{
        "type": "workflow_execute",
        "workflow": "Documents.Reindex"
    }, {
        "type": "workflow_execute",
        "workflow": "documents.reindex"
    }]);
    let error = PluginManifest::parse(duplicate).expect_err("normalized keys must be unique");
    assert!(error.contains("duplicate capability 'workflow_execute:documents.reindex'"));
}

#[test]
fn actor_permissions_are_structural_and_distinct_from_capabilities() {
    let original_capability_count = PluginManifest::parse(home_manifest())
        .expect("base manifest")
        .backend
        .expect("backend")
        .capabilities
        .len();
    let mut valid = home_manifest();
    valid["permissions"] = json!(["documents.read", "documents.execute"]);
    let parsed = PluginManifest::parse(valid).expect("actor permissions should parse");
    assert_eq!(parsed.permissions.len(), 2);
    assert_eq!(
        parsed.backend.expect("backend").capabilities.len(),
        original_capability_count
    );

    let mut duplicate = home_manifest();
    duplicate["permissions"] = json!(["Documents.Read", "documents.read"]);
    let error = PluginManifest::parse(duplicate)
        .expect_err("actor permission identity is case insensitive");
    assert!(error.contains("duplicate actor permission 'documents.read'"));

    let mut invalid = home_manifest();
    invalid["permissions"] = json!(["documents//read"]);
    let error =
        PluginManifest::parse(invalid).expect_err("permission identifiers must be structural");
    assert!(error.contains("unsupported characters"));
}

#[test]
fn event_emit_and_use_capabilities_are_structural_and_case_insensitive() {
    let mut duplicate_event = home_manifest();
    duplicate_event["backend"]["capabilities"] = json!([{
        "type": "event_emit",
        "event": "Platform.Audit"
    }, {
        "type": "event_emit",
        "event": "platform.audit"
    }]);
    let error = PluginManifest::parse(duplicate_event)
        .expect_err("event capability identity is case insensitive");
    assert!(error.contains("duplicate capability 'event_emit:platform.audit'"));

    let mut invalid_use = home_manifest();
    invalid_use["backend"]["capabilities"] = json!([{
        "type": "use",
        "capability": ".documents.read"
    }]);
    let error = PluginManifest::parse(invalid_use)
        .expect_err("protected capability identifiers must be structural");
    assert!(error.contains("non-empty dot-separated segments"));
}

#[test]
fn rejects_empty_or_duplicate_storage_operations() {
    let mut empty = home_manifest();
    empty["backend"]["capabilities"] = json!([{
        "type": "storage",
        "scope": "plugin",
        "operations": []
    }]);
    let error = PluginManifest::parse(empty)
        .expect_err("storage capability must name at least one operation");
    assert!(error.contains("must contain at least one operation"));

    let mut duplicate = home_manifest();
    duplicate["backend"]["capabilities"] = json!([{
        "type": "storage",
        "scope": "plugin",
        "operations": ["read", "read"]
    }]);
    let error =
        PluginManifest::parse(duplicate).expect_err("duplicate storage operations should fail");
    assert!(error.contains("duplicate operation 'read'"));
}

#[test]
fn rejects_duplicate_object_capability_operations_case_insensitively() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"][0]["operations"] = json!(["list", "LIST"]);

    let error = PluginManifest::parse(manifest)
        .expect_err("duplicate object capability operations should fail");
    assert!(error.contains("contains duplicate operation 'list'"));
}

#[test]
fn rejects_invalid_object_capability_operation() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"][0]["operations"] = json!(["plugin/list"]);

    let error = PluginManifest::parse(manifest)
        .expect_err("invalid object capability operation should fail");
    assert!(error.contains("contains unsupported characters"));
}

#[test]
fn rejects_empty_object_capability_operations() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"][0]["operations"] = json!([]);

    let error = PluginManifest::parse(manifest)
        .expect_err("object capability must name at least one operation");
    assert!(error.contains("must contain at least one operation"));
}

#[test]
fn missing_object_read_operations_is_a_validation_error_not_deserialization_error() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"][0]
        .as_object_mut()
        .expect("capability should be an object")
        .remove("operations");

    let error = PluginManifest::parse_detailed(manifest)
        .expect_err("object capability must explicitly name operations");

    assert_eq!(error.stage, ManifestValidationStage::Validation);
    assert!(error.diagnostics.iter().any(|diagnostic| {
        diagnostic.path == "backend.capabilities[0].operations"
            && diagnostic
                .message
                .contains("must contain at least one operation")
    }));
}

#[test]
fn missing_object_write_operations_is_a_validation_error_not_deserialization_error() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "object_write",
        "resource": "runtime"
    }]);

    let error = PluginManifest::parse_detailed(manifest)
        .expect_err("object capability must explicitly name operations");

    assert_eq!(error.stage, ManifestValidationStage::Validation);
    assert!(error.diagnostics.iter().any(|diagnostic| {
        diagnostic.path == "backend.capabilities[0].operations"
            && diagnostic
                .message
                .contains("must contain at least one operation")
    }));
}

#[test]
fn validates_structured_outbound_http_capability() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "network_http",
        "hosts": ["api.example.com", "*.sharepoint.com"],
        "methods": ["GET", "post"]
    }]);

    let parsed =
        PluginManifest::parse(manifest).expect("structured outbound HTTP capability should parse");
    let capability = &parsed.backend.unwrap().capabilities[0];
    assert!(
        matches!(capability, PluginCapability::NetworkHttp { hosts, methods }
        if hosts.len() == 2 && methods == &vec!["GET".to_string(), "post".to_string()])
    );
}

#[test]
fn validates_operation_and_path_scoped_sftp_capability() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "network_sftp",
        "operations": ["list", "download", "move"],
        "paths": ["/inbox", "/archive/customers"]
    }]);

    let parsed = PluginManifest::parse(manifest)
        .expect("structurally scoped outbound SFTP capability should parse");
    let capability = &parsed.backend.unwrap().capabilities[0];
    assert!(matches!(
        capability,
        PluginCapability::NetworkSftp {
            operations,
            paths,
        } if operations == &vec![
                SftpOperation::List,
                SftpOperation::Download,
                SftpOperation::Move,
            ]
            && paths == &vec!["/inbox".to_string(), "/archive/customers".to_string()]
    ));
}

#[test]
fn rejects_unsafe_or_ambiguous_sftp_capability() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "network_sftp",
        "operations": ["download", "download"],
        "paths": ["relative", "/inbox/../secret"]
    }]);

    let error =
        PluginManifest::parse(manifest).expect_err("unsafe outbound SFTP capability should fail");
    assert!(error.contains("duplicate operation 'download'"));
    assert!(error.contains("SFTP path must be absolute"));
    assert!(error.contains("cannot contain '.' or '..' segments"));
}

#[test]
fn rejects_unsafe_or_ambiguous_outbound_http_capabilities() {
    let mut manifest = home_manifest();
    manifest["backend"]["capabilities"] = json!([{
        "type": "network_http",
        "hosts": ["localhost", "https://api.example.com", "*.com"],
        "methods": ["GET", "get", "TRACE"]
    }]);

    let error = PluginManifest::parse(manifest)
        .expect_err("unsafe outbound HTTP capability should fail")
        .to_string();
    assert!(error.contains("localhost"));
    assert!(error.contains("without scheme"));
    assert!(error.contains("fully qualified"));
    assert!(error.contains("duplicate method 'GET'"));
    assert!(error.contains("unsupported outbound HTTP method 'TRACE'"));
}

#[test]
fn parses_compatible_backend_provider_contract() {
    PluginManifest::parse(backend_provider_manifest("1.2.0", "^1.0.0"))
        .expect("compatible backend provider contract should parse");
}

#[test]
fn parses_backend_provider_capability_without_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        provider_contributions: vec![plugmatica_protocol::ProviderContributionDescriptor {
            key: "summary.renderer.external".to_string(),
            target: plugmatica_protocol::ProviderTarget::capability("summary.renderer", true),
            contract: BackendContractRequirement::new("plugmatica.summary-renderer", "^1.0.0"),
            handler: "summary.renderer.external".to_string(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize capability provider descriptor");

    let parsed = PluginManifest::parse(manifest)
        .expect("capability provider target should not require a concrete plugin dependency");
    let contribution = &parsed
        .backend
        .expect("backend")
        .descriptor
        .provider_contributions[0];
    assert!(contribution.target.direct_plugin().is_none());
    assert!(
        contribution
            .target
            .target_capability()
            .is_some_and(|target| target.required)
    );
}

#[test]
fn parses_backend_operation_capability_without_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        operation_hooks: vec![plugmatica_protocol::OperationHookDescriptor {
            key: "after-customer-create".to_string(),
            target: plugmatica_protocol::BackendOperationTarget::capability(
                plugmatica_protocol::BackendSurface::Command,
                "customer.create",
                "execute",
                BackendContractRequirement::new("plugmatica.customer.create", "^1.0.0"),
                true,
            ),
            phases: vec![plugmatica_protocol::BackendOperationPhase::After],
            handler: "after-customer-create".to_string(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize capability operation descriptor");

    let parsed = PluginManifest::parse(manifest)
        .expect("capability operation target should not require a concrete plugin dependency");
    let hook = &parsed.backend.expect("backend").descriptor.operation_hooks[0];
    assert!(hook.target.direct_plugin().is_none());
    assert!(
        hook.target
            .target_capability()
            .is_some_and(|target| target.required)
    );
}

#[test]
fn direct_backend_operation_target_still_requires_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        operation_hooks: vec![plugmatica_protocol::OperationHookDescriptor {
            key: "after-customer-create".to_string(),
            target: plugmatica_protocol::BackendOperationTarget::new(
                "plugmatica.customer",
                plugmatica_protocol::BackendSurface::Command,
                "customer.create",
                "execute",
            ),
            phases: vec![plugmatica_protocol::BackendOperationPhase::After],
            handler: "after-customer-create".to_string(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize direct operation descriptor");

    let error = PluginManifest::parse(manifest)
        .expect_err("direct operation target must keep its plugin dependency")
        .to_string();
    assert!(error.contains("plugmatica.customer"));
}

#[test]
fn reserved_relationship_deletion_selector_needs_no_wildcard_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        subscriptions: vec![plugmatica_protocol::EventSubscriptionDescriptor {
            key: "relationship.subject.deleted".into(),
            target: plugmatica_protocol::BackendEventTarget::new(
                plugmatica_protocol::RELATIONSHIP_DELETE_SOURCE,
                plugmatica_protocol::RELATIONSHIP_DELETE_EVENT,
            ),
            handler: "relationship.subject.deleted".into(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize reserved deletion selector");

    PluginManifest::parse(manifest)
        .expect("exact host-managed selector must not depend on a '*' plugin");
}

#[test]
fn other_wildcard_event_target_still_requires_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        subscriptions: vec![plugmatica_protocol::EventSubscriptionDescriptor {
            key: "unbounded.events".into(),
            target: plugmatica_protocol::BackendEventTarget::new("*", "entity.*.updated"),
            handler: "unbounded.events".into(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize non-reserved wildcard selector");

    let error = PluginManifest::parse(manifest)
        .expect_err("only the exact host-managed deletion selector is exempt")
        .to_string();
    assert!(error.contains("backend descriptor targets plugin '*'"));
}

#[test]
fn relationship_owner_grants_use_normal_manifest_access_policy_validation() {
    let mut manifest = home_manifest();
    let entity: plugmatica_protocol::EntityDescriptor = serde_json::from_value(json!({
        "key": "case_file",
        "fields": [{"name": "id", "kind": "id", "id": true,
            "nullable": false, "indexed": true}],
        "relationships": {
            "attach": {"visibility": "protected", "capability": ""},
            "read": {"visibility": "public", "requiredScope": ""}
        }
    }))
    .expect("deserialize malformed owner policy for manifest validation");
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        entities: vec![entity],
        ..Default::default()
    })
    .expect("serialize relationship owner descriptor");

    let error = PluginManifest::parse(manifest)
        .expect_err("malformed owner grants must never install")
        .to_string();
    assert!(error.contains("relationships.attach protected visibility requires capability"));
    assert!(error.contains("relationships.read.requiredScope cannot be empty"));
}

#[test]
fn direct_backend_provider_target_still_requires_plugin_dependency() {
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"] = serde_json::to_value(PluginBackendDescriptor {
        provider_contributions: vec![plugmatica_protocol::ProviderContributionDescriptor {
            key: "summary.renderer.external".to_string(),
            target: plugmatica_protocol::ProviderTarget::new(
                "plugmatica.external-renderer",
                "summary.renderer",
            ),
            contract: BackendContractRequirement::new("plugmatica.summary-renderer", "^1.0.0"),
            handler: "summary.renderer.external".to_string(),
            order: 100,
        }],
        ..Default::default()
    })
    .expect("serialize direct provider descriptor");

    let error = PluginManifest::parse(manifest)
        .expect_err("direct external provider target should still require a dependency");
    assert!(error.contains("no matching dependencies.plugins entry"));
    assert!(error.contains("plugmatica.external-renderer"));
}

#[test]
fn rejects_incompatible_local_backend_provider_contract() {
    let error = PluginManifest::parse(backend_provider_manifest("2.0.0", "^1.0.0"))
        .expect_err("incompatible backend provider contract should fail");
    assert!(error.contains("does not accept target version"));
}

#[test]
fn rejects_multiple_local_contributions_for_single_backend_provider() {
    let mut manifest = backend_provider_manifest("1.0.0", "^1.0.0");
    let mut duplicate = manifest["backend"]["descriptor"]["providerContributions"][0].clone();
    duplicate["key"] = json!("summary.renderer.secondary");
    manifest["backend"]["descriptor"]["providerContributions"]
        .as_array_mut()
        .expect("provider contributions array")
        .push(duplicate);

    let error = PluginManifest::parse(manifest)
        .expect_err("single provider point should reject multiple local contributions");
    assert!(error.contains("allows a single contribution"));
}

#[test]
fn rejects_previous_manifest_version() {
    let mut manifest = home_manifest();
    manifest["manifestVersion"] = json!(PLUGIN_MANIFEST_VERSION + 1);

    let error =
        PluginManifest::parse(manifest).expect_err("previous manifest versions are not supported");
    assert!(error.contains(&format!(
        "manifestVersion must be {PLUGIN_MANIFEST_VERSION}"
    )));
}

#[test]
fn rejects_non_current_protocol_version() {
    let mut manifest = home_manifest();
    manifest["protocolVersion"] = json!("999.0");

    let error = PluginManifest::parse(manifest)
        .expect_err("non-current protocol versions are not supported");
    assert!(error.contains(&format!(
        "protocolVersion must be '{PLUGIN_PROTOCOL_VERSION}'"
    )));
}

#[test]
fn backend_descriptor_is_required() {
    let mut manifest = home_manifest();
    manifest["backend"]
        .as_object_mut()
        .expect("backend object")
        .remove("descriptor");

    let error = PluginManifest::parse(manifest)
        .expect_err("backend packages require the current compiled descriptor");
    assert!(error.contains("descriptor"));
}

#[test]
fn parses_sample_extension_manifest() {
    PluginManifest::parse(sample_manifest()).expect("sample manifest should parse");
}

#[test]
fn rejects_external_extension_without_dependency() {
    let mut manifest = sample_manifest();
    manifest["dependencies"]["plugins"] = json!([]);

    let error = PluginManifest::parse(manifest).expect_err("missing dependency should fail");
    assert!(error.contains("no matching dependencies.plugins entry"));
}

#[test]
fn parses_capability_extension_without_plugin_dependency() {
    let mut manifest = sample_manifest();
    manifest["dependencies"]["plugins"] = json!([]);
    manifest["frontend"]["extensions"] = json!([{ "kind": "ui", "key": "dashboard-card", "target": { "capability": { "required": true }, "surface": "slot_container", "key": "dashboard.main", "point": "content" }, "module": "./HomeDashboardCard", "order": 100, "contract": { "id": "plugmatica.ui.slot-container", "version": "^1.0.0" }, "metadata": {} }]);
    let parsed = PluginManifest::parse(manifest).expect("capability extension");
    let frontend = parsed.frontend.expect("frontend");
    let extension = &frontend.extensions[0];
    assert!(extension.target_plugin().is_none());
    assert!(
        extension
            .target_capability()
            .is_some_and(|capability| capability.required)
    );
}

#[test]
fn rejects_extension_target_with_plugin_and_capability() {
    let mut manifest = sample_manifest();
    manifest["frontend"]["extensions"][0]["target"]["capability"] = json!({ "required": true });
    let error = PluginManifest::parse(manifest).expect_err("must reject dual owner");
    assert!(error.contains("cannot declare both") || error.contains("exactly one"));
}

#[test]
fn rejects_extension_target_without_plugin_or_capability() {
    let mut manifest = sample_manifest();
    manifest["frontend"]["extensions"][0]["target"]
        .as_object_mut()
        .expect("target")
        .remove("plugin");
    let error = PluginManifest::parse(manifest).expect_err("must reject missing owner");
    assert!(error.contains("plugin") && error.contains("capability"));
}

#[test]
fn rejects_runtime_owned_page_identity() {
    let mut manifest = home_manifest();
    manifest["shell"]["pages"][0]["pluginIdentifier"] = json!("spoofed.plugin");

    let error =
        PluginManifest::parse(manifest).expect_err("runtime-owned manifest field should fail");
    assert!(error.contains("unknown field `pluginIdentifier`"));
}

#[test]
fn rejects_deployment_url_as_package_entry_point() {
    let mut manifest = home_manifest();
    manifest["frontend"]["entryPoint"] =
        json!("/api/plugins/plugmatica.home/assets/remoteEntry.js");

    let error = PluginManifest::parse(manifest)
        .expect_err("deployment URL should not be accepted in package metadata");
    assert!(error.contains("safe package-relative artifact path"));
}

#[test]
fn plugin_configuration_variables_cannot_be_forged_in_a_manifest() {
    use plugmatica_protocol::{
        ConfigurationProtection, ConfigurationValueType, ConfigurationVariableDescriptor,
    };
    let definition = ConfigurationVariableDescriptor {
        key: "plugmatica.home:oauth.client-id".into(),
        title: "OAuth Client ID".into(),
        description: String::new(),
        value_type: ConfigurationValueType::String,
        protection: ConfigurationProtection::Secret,
        required: true,
        scope_policy: Default::default(),
    };
    let mut manifest = home_manifest();
    manifest["backend"]["descriptor"]["configurationVariables"] = json!([definition]);
    manifest["configurationVariables"] =
        manifest["backend"]["descriptor"]["configurationVariables"].clone();
    assert!(PluginManifest::parse(manifest.clone()).is_ok());
    manifest["configurationVariables"][0]["protection"] = json!("ordinary");
    assert!(PluginManifest::parse(manifest).is_err());
}
