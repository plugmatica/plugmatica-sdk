use plugmatica_example_operations::register_plugin;
use plugmatica_protocol::{
    GuestInvocation, GuestInvocationValue, PluginHttpRequest, WorkflowNodeExecutor,
    WorkflowNodeIdempotency,
};
use plugmatica_testing::{assert_descriptor_valid, registry_from, TestRuntime};
use serde_json::json;
use std::collections::BTreeMap;

#[test]
fn http_parsing_and_structured_error_are_stable() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);

    let failed = runtime.invoke(
        "plugmatica.example-operations",
        "1.0.0",
        &registry,
        GuestInvocation::Http {
            request: PluginHttpRequest {
                method: "PATCH".into(),
                path: "/widgets/W-1".into(),
                query: Some("verbose=true".into()),
                body: Some(json!({"name": ""})),
                headers: BTreeMap::from([("x-request-id".into(), "REQ-1".into())]),
            },
        },
    );
    assert!(!failed.ok);
    let error = failed.error.expect("structured plugin error");
    assert_eq!(error.code, "widget_name_required");
    assert_eq!(error.status, Some(400));
    assert_eq!(error.details, Some(json!({"field": "name"})));
}

#[test]
fn command_query_and_custom_operations_are_registered() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);

    for invocation in [
        GuestInvocation::Command {
            key: "rebuild".into(),
            payload: json!({"force": true}),
        },
        GuestInvocation::Query {
            key: "summary".into(),
            payload: json!({"active": true}),
        },
        GuestInvocation::Custom {
            surface: "widget_tools".into(),
            operation: "preview".into(),
            payload: json!({"pid": "W-1"}),
        },
    ] {
        let response = runtime.invoke(
            "plugmatica.example-operations",
            "1.0.0",
            &registry,
            invocation,
        );
        assert!(response.ok, "operation failed: {response:?}");
        assert!(matches!(
            response.value,
            Some(GuestInvocationValue::Json(_))
        ));
    }
}

#[test]
fn job_backed_workflow_action_is_distributable_and_retry_safe() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);

    let descriptor = registry.descriptor();
    let action = descriptor
        .workflow_nodes
        .iter()
        .find(|node| node.node_type == "plugmatica.example-operations:action:rebuild-search")
        .expect("job-backed workflow action");
    assert_eq!(action.required_scopes, vec!["widgets.admin"]);
    assert_eq!(action.idempotency, WorkflowNodeIdempotency::Idempotent);
    assert_eq!(action.retry_policy.max_attempts, 3);
    assert!(matches!(
        action.executor.as_ref(),
        Some(WorkflowNodeExecutor::Job { job }) if job == "search.rebuild"
    ));

    let response = runtime.invoke(
        "plugmatica.example-operations",
        "1.0.0",
        &registry,
        GuestInvocation::Job {
            key: "search.rebuild".into(),
            payload: json!({"executionKey": "WF-EXEC-1"}),
        },
    );
    assert!(response.ok, "job failed: {response:?}");
    assert!(matches!(
        response.value,
        Some(GuestInvocationValue::Json(value))
            if value == json!({"accepted": true, "executionKey": "WF-EXEC-1"})
    ));
}

#[test]
fn typed_job_rejects_missing_and_invalid_execution_keys_with_original_error() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);
    for payload in [json!({}), json!({"executionKey": 42}), json!(null)] {
        let response = runtime.invoke(
            "plugmatica.example-operations",
            "1.0.0",
            &registry,
            GuestInvocation::Job {
                key: "search.rebuild".into(),
                payload,
            },
        );
        assert!(!response.ok);
        let error = response.error.expect("typed input error");
        assert_eq!(error.code, "execution_key_required");
        assert_eq!(error.message, "executionKey is required");
        assert_eq!(error.status, Some(400));
    }
}

#[test]
fn direct_typed_http_route_preserves_status_and_fixed_input_error() {
    use plugmatica_sdk::prelude::{
        AccessPolicy, HttpInput, Method, PluginContext, PluginRegistry, Result, StatusCode,
    };
    use serde::{Deserialize, Serialize};

    #[derive(Deserialize)]
    struct CounterInput {
        count: u32,
    }
    #[derive(Serialize)]
    struct CounterOutput {
        doubled: u32,
    }
    fn double(_ctx: PluginContext, input: CounterInput) -> Result<CounterOutput> {
        Ok(CounterOutput {
            doubled: input.count * 2,
        })
    }

    // This is a direct HTTP invocation, not a command dispatch. It does not
    // create a second callable command or add command hooks to the endpoint.
    let mut registry = PluginRegistry::new();
    registry.route_typed_with_access(
        Method::Post,
        "/counter",
        AccessPolicy::public(),
        HttpInput::Body,
        StatusCode::CREATED,
        double,
    );
    assert_descriptor_valid(&registry);
    let runtime = TestRuntime::new();
    let invoke = |body| {
        runtime.invoke(
            "plugmatica.example-operations",
            "1.0.0",
            &registry,
            GuestInvocation::Http {
                request: PluginHttpRequest {
                    method: "POST".into(),
                    path: "/counter".into(),
                    query: None,
                    body,
                    headers: Default::default(),
                },
            },
        )
    };

    let valid = invoke(Some(json!({"count": 4})));
    assert!(valid.ok, "typed route failed: {valid:?}");
    let GuestInvocationValue::Http(created) = valid.value.expect("HTTP response") else {
        panic!("typed route must return an HTTP value");
    };
    assert_eq!(created.status, 201);
    assert_eq!(created.body, json!({"doubled": 8}));
    assert!(registry.descriptor().commands.is_empty());

    let malformed = invoke(Some(json!({"count": "nope"})));
    assert!(!malformed.ok);
    let error = malformed.error.expect("malformed typed HTTP input");
    assert_eq!(error.code, "invalid_json_body");
    assert_eq!(error.status, Some(400));
    assert!(error.message.starts_with("Request JSON body is invalid:"));

    let missing = invoke(None);
    assert!(!missing.ok);
    assert_eq!(
        missing.error.expect("missing body").code,
        "missing_json_body"
    );
}
