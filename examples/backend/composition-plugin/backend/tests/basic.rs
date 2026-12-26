use plugmatica_example_composition::register_plugin;
use plugmatica_protocol::{
    BackendOperationPhase, BackendSurface, GuestInvocation, GuestInvocationValue,
};
use plugmatica_testing::{assert_descriptor_valid, registry_from, TestRuntime};
use serde_json::json;

#[test]
fn descriptor_covers_events_hooks_providers_and_jobs() {
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();

    assert!(descriptor
        .events
        .iter()
        .any(|item| item.key == "composition.changed"));
    assert_eq!(descriptor.subscriptions.len(), 2);
    assert_eq!(descriptor.jobs.len(), 1);
    assert_eq!(descriptor.provider_points.len(), 1);
    assert_eq!(descriptor.provider_contributions.len(), 2);

    let hook = descriptor
        .operation_hooks
        .iter()
        .find(|item| item.key == "composition.customer_update_audit")
        .expect("hook");
    assert_eq!(hook.target.surface, BackendSurface::Entity);
    assert_eq!(
        hook.phases,
        vec![
            BackendOperationPhase::Before,
            BackendOperationPhase::After,
            BackendOperationPhase::Error,
            BackendOperationPhase::Finally,
        ]
    );
}

#[test]
fn native_runtime_captures_events_jobs_and_cross_plugin_calls() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);

    let published = runtime.invoke(
        "plugmatica.example-composition",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "composition.publish".into(),
            payload: json!({ "customerPid": "customer-1" }),
        },
    );
    assert!(published.ok);
    assert_eq!(runtime.events().len(), 1);
    assert_eq!(runtime.jobs().len(), 1);

    runtime.register_cross_result(
        "query",
        "plugmatica.customer",
        "customer.get",
        json!({ "pid": "customer-1", "name": "Example" }),
    );
    let called = runtime.invoke(
        "plugmatica.example-composition",
        "1.0.0",
        &registry,
        GuestInvocation::Command {
            key: "composition.customer".into(),
            payload: json!({ "pid": "customer-1" }),
        },
    );
    assert!(called.ok);
    assert_eq!(
        called.value,
        Some(GuestInvocationValue::Json(
            json!({ "pid": "customer-1", "name": "Example" })
        ))
    );
}
