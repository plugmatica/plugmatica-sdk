use super::*;

#[test]
fn retry_policy_is_bounded() {
    let descriptor = WorkflowNodeDescriptor {
        node_type: "example:action:test".into(),
        title: "Test".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        category: "Actions".into(),
        category_key: None,
        icon: None,
        kind: WorkflowNodeKind::Action,
        config_schema: Value::Null,
        input_schema: Value::Null,
        output_schema: Value::Null,
        required_scopes: vec![],
        resource_bindings: vec![],
        executor: Some(WorkflowNodeExecutor::Command {
            command: "test".into(),
        }),
        trigger: None,
        idempotency: WorkflowNodeIdempotency::Idempotent,
        retry_policy: WorkflowRetryPolicy {
            max_attempts: 11,
            initial_backoff_seconds: 1,
            max_backoff_seconds: 2,
        },
        summary: None,
        contract_version: 1,
        contract_fingerprint: String::new(),
        deprecated: false,
        replacement: None,
    };
    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("maxAttempts")));
}
#[test]
fn summary_projection_is_bounded_and_schema_backed() {
    let mut descriptor = WorkflowNodeDescriptor {
        node_type: "example:action:test".into(),
        title: "Test".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        category: "Actions".into(),
        category_key: None,
        icon: None,
        kind: WorkflowNodeKind::Action,
        config_schema: serde_json::json!({"type":"object","properties":{"mode":{"type":"string"}}}),
        input_schema: serde_json::json!({
            "type":"object",
            "properties":{
                "company":{"type":"object","properties":{"status":{"type":"string"}}},
                "secret":{"type":"string","x-plugmatica-sensitive":true},
                "credentials":{"type":"object","x-plugmatica-sensitive":true,"properties":{"username":{"type":"string"}}}
            }
        }),
        output_schema: Value::Null,
        required_scopes: vec![],
        resource_bindings: vec![],
        executor: Some(WorkflowNodeExecutor::Command {
            command: "test".into(),
        }),
        trigger: None,
        idempotency: WorkflowNodeIdempotency::Idempotent,
        retry_policy: WorkflowRetryPolicy::default(),
        summary: Some(WorkflowNodeSummaryDescriptor {
            fields: vec![WorkflowNodeSummaryField {
                source: WorkflowNodeSummarySource::Input,
                path: "company.status".into(),
                label: "Status".into(),
                label_key: None,
                display: WorkflowNodeSummaryDisplay::Value,
            }],
            required_inputs: true,
        }),
        contract_version: 1,
        contract_fingerprint: String::new(),
        deprecated: false,
        replacement: None,
    };
    assert!(descriptor.validate("example").is_empty());

    descriptor.summary.as_mut().unwrap().fields[0].path = "company.missing".into();
    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("unknown Input path 'company.missing'")));

    descriptor.summary.as_mut().unwrap().fields[0].path = "secret".into();
    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("cannot expose sensitive/write-only")));

    descriptor.summary.as_mut().unwrap().fields[0].path = "credentials.username".into();
    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("cannot expose sensitive/write-only")));
}

#[test]
fn plugin_actions_are_command_or_job_backed_and_at_most_once_is_not_retried() {
    let mut descriptor = WorkflowNodeDescriptor {
        node_type: "example:action:test".into(),
        title: "Test".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        category: "Actions".into(),
        category_key: None,
        icon: None,
        kind: WorkflowNodeKind::Action,
        config_schema: serde_json::json!({"type":"object"}),
        input_schema: serde_json::json!({"type":"object"}),
        output_schema: serde_json::json!({"type":"object"}),
        required_scopes: vec![],
        resource_bindings: vec![],
        executor: Some(WorkflowNodeExecutor::Provider {
            provider: "example.provider".into(),
            operation: "execute".into(),
        }),
        trigger: None,
        idempotency: WorkflowNodeIdempotency::AtMostOnce,
        retry_policy: WorkflowRetryPolicy::default(),
        summary: None,
        contract_version: 1,
        contract_fingerprint: String::new(),
        deprecated: false,
        replacement: None,
    };

    let errors = descriptor.validate("example");
    assert!(errors
        .iter()
        .any(|error| error.contains("owning-plugin command or job")));
    assert!(errors
        .iter()
        .any(|error| error.contains("at-most-once execution")));

    descriptor.executor = Some(WorkflowNodeExecutor::Command {
        command: "test".into(),
    });
    descriptor.retry_policy.max_attempts = 1;
    assert!(descriptor.validate("example").is_empty());
}

#[test]
fn workflow_node_schema_rejects_unknown_required_properties() {
    let descriptor = WorkflowNodeDescriptor {
        node_type: "example:action:test".into(),
        title: "Test".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        category: "Actions".into(),
        category_key: None,
        icon: None,
        kind: WorkflowNodeKind::Action,
        config_schema: serde_json::json!({
            "type":"object",
            "properties":{"known":{"type":"string"}},
            "required":["missing"]
        }),
        input_schema: serde_json::json!({"type":"object"}),
        output_schema: serde_json::json!({"type":"object"}),
        required_scopes: vec![],
        resource_bindings: vec![],
        executor: Some(WorkflowNodeExecutor::Command {
            command: "test".into(),
        }),
        trigger: None,
        idempotency: WorkflowNodeIdempotency::AtMostOnce,
        retry_policy: WorkflowRetryPolicy {
            max_attempts: 1,
            initial_backoff_seconds: 1,
            max_backoff_seconds: 1,
        },
        summary: None,
        contract_version: 1,
        contract_fingerprint: String::new(),
        deprecated: false,
        replacement: None,
    };

    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("required references unknown property 'missing'")));
}

#[test]
fn workflow_node_config_schema_rejects_persisted_sensitive_fields() {
    let descriptor = WorkflowNodeDescriptor {
        node_type: "example:action:test".into(),
        title: "Test".into(),
        title_key: None,
        description: String::new(),
        description_key: None,
        category: "Actions".into(),
        category_key: None,
        icon: None,
        kind: WorkflowNodeKind::Action,
        config_schema: serde_json::json!({
            "type":"object",
            "properties":{"token":{"type":"string","x-sensitive":true}}
        }),
        input_schema: serde_json::json!({"type":"object"}),
        output_schema: serde_json::json!({"type":"object"}),
        required_scopes: vec![],
        resource_bindings: vec![],
        executor: Some(WorkflowNodeExecutor::Command {
            command: "test".into(),
        }),
        trigger: None,
        idempotency: WorkflowNodeIdempotency::AtMostOnce,
        retry_policy: WorkflowRetryPolicy {
            max_attempts: 1,
            initial_backoff_seconds: 1,
            max_backoff_seconds: 1,
        },
        summary: None,
        contract_version: 1,
        contract_fingerprint: String::new(),
        deprecated: false,
        replacement: None,
    };

    assert!(descriptor
        .validate("example")
        .iter()
        .any(|error| error.contains("cannot persist sensitive/write-only")));
}
