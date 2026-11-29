use super::*;

#[test]
fn managed_resource_ref_rejects_unstable_ids() {
    assert!(WorkflowManagedResourceRef {
        kind: WorkflowManagedResourceKind::Connection,
        id: "  profile ".into(),
    }
    .validate()
    .is_err());
    assert!(WorkflowManagedResourceRef {
        kind: WorkflowManagedResourceKind::Connection,
        id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
    }
    .validate()
    .is_ok());
}

#[test]
fn resource_binding_descriptor_is_source_less_and_bounded() {
    let descriptor = WorkflowResourceBindingDescriptor {
        config_path: "connection".into(),
        kind: WorkflowManagedResourceKind::Connection,
        required: true,
        compatible_types: vec!["acme.crm".into()],
        compatible_capabilities: vec![],
        required_scopes: vec!["crm.write".into()],
        default_binding_key: None,
    };
    assert!(descriptor.validate().is_empty());
}

#[test]
fn connection_binding_accepts_platform_default_key() {
    let descriptor = WorkflowResourceBindingDescriptor {
        config_path: "connection".into(),
        kind: WorkflowManagedResourceKind::Connection,
        required: true,
        compatible_types: vec!["acme.crm".into()],
        compatible_capabilities: vec![],
        required_scopes: vec![],
        default_binding_key: Some("crm.delivery.default".into()),
    };
    assert!(descriptor.validate().is_empty());
}
