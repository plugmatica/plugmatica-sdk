use plugmatica_protocol::{GuestInvocation, GuestInvocationValue, PluginHttpRequest};
use plugmatica_testing::{assert_descriptor_valid, registry_from, TestRuntime};
use plugmatica_example_notes::register_plugin;
use serde_json::json;


#[test]
fn create_then_read_note() {
    let runtime = TestRuntime::new();
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);

    let created = runtime.invoke(
        "plugmatica.example-notes",
        "1.0.0",
        &registry,
        GuestInvocation::Http {
            request: PluginHttpRequest {
                method: "POST".to_string(),
                path: "/notes".to_string(),
                query: None,
                body: Some(json!({
                    "title": "First note",
                    "body": "Created in the native SDK test"
                })),
                headers: Default::default(),
            },
        },
    );

    assert!(created.ok, "create route failed: {created:?}");
    let GuestInvocationValue::Http(created) = created.value.expect("create response value") else {
        panic!("create route must return an HTTP response");
    };
    assert_eq!(created.status, 201);
    let pid = created.body["pid"]
        .as_str()
        .expect("create response should contain pid")
        .to_string();

    let fetched = runtime.invoke(
        "plugmatica.example-notes",
        "1.0.0",
        &registry,
        GuestInvocation::Http {
            request: PluginHttpRequest {
                method: "GET".to_string(),
                path: format!("/notes/{pid}"),
                query: None,
                body: None,
                headers: Default::default(),
            },
        },
    );

    assert!(fetched.ok, "get route failed: {fetched:?}");
    let GuestInvocationValue::Http(fetched) = fetched.value.expect("get response value") else {
        panic!("get route must return an HTTP response");
    };
    assert_eq!(fetched.status, 200);
    assert_eq!(fetched.body["pid"], pid);
    assert_eq!(fetched.body["note"]["title"], "First note");
    assert_eq!(
        fetched.body["note"]["body"],
        "Created in the native SDK test"
    );
}
