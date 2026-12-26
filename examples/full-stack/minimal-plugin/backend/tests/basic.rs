use example_full_stack_minimal::register_plugin;
use plugmatica_protocol::{GuestInvocation, GuestInvocationValue, PluginHttpRequest};
use plugmatica_testing::{assert_descriptor_valid, registry_from, TestRuntime};

#[test]
fn full_stack_hello_is_declared_and_executes() {
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();
    let routes = &descriptor.routes;
    assert!(routes
        .iter()
        .any(|route| route.method == "GET" && route.path == "/hello"));

    let runtime = TestRuntime::new();
    let result = runtime.invoke(
        "example.full-stack-minimal",
        "1.0.0",
        &registry,
        GuestInvocation::Http {
            request: PluginHttpRequest {
                method: "GET".into(),
                path: "/hello".into(),
                query: None,
                body: None,
                headers: Default::default(),
            },
        },
    );
    assert!(result.ok, "hello route failed: {result:?}");
    let Some(GuestInvocationValue::Http(response)) = result.value else {
        panic!("hello route must return an HTTP response");
    };
    assert_eq!(response.status, 200);
    assert_eq!(response.body["message"], "Hello from the backend");
}

#[test]
fn required_variable_descriptor_and_probe_route_are_owned_by_this_plugin() {
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);
    let descriptor = registry.descriptor();
    let variable = descriptor
        .configuration_variables
        .iter()
        .find(|item| item.key == "example.full-stack-minimal:acceptance.probe")
        .expect("required Variable must be declared in the installed descriptor");
    assert!(variable.required);
    assert_eq!(
        variable.protection,
        plugmatica_protocol::ConfigurationProtection::Secret
    );
    assert_eq!(
        variable.scope_policy,
        plugmatica_protocol::ConfigurationScopePolicy::CurrentScope
    );
    assert!(descriptor
        .routes
        .iter()
        .any(|route| route.method == "GET" && route.path == "/required-variable"));
}
