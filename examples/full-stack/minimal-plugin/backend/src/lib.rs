//! Minimal full-stack plugin: the frontend calls one host-executed read route.
use plugmatica_sdk::prelude::*;

// Personalized by the existing scaffold tool together with the plugin key.
const VARIABLE_KEY: &str = "example.full-stack-minimal:acceptance.probe";

fn required_variable(ctx: PluginContext, _request: Request) -> Result<Response> {
    // The installed host resolves this declared key and reports missing required
    // values before the guest can receive a value. This route never echoes the
    // secret, including after an administrator has provisioned it.
    let value: Option<String> = ctx.variables().get(VARIABLE_KEY)?;
    let _value = value.ok_or_else(|| {
        Error::internal("required Configuration Variable was not resolved by the host")
    })?;
    Response::ok().json(json!({ "configured": true }))
}

fn hello(_ctx: PluginContext, _request: Request) -> Result<Response> {
    Response::ok().json(json!({ "message": "Hello from the backend" }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    // Public to an authenticated actor. The installed host, not TestRuntime,
    // enforces authentication and guest-session policy for HTTP routes.
    registry
        .configuration_variable(ConfigurationVariableDescriptor {
            key: VARIABLE_KEY.into(),
            title: "Acceptance probe".into(),
            description: "Required secret used only to verify installed-host Variable resolution."
                .into(),
            value_type: ConfigurationValueType::String,
            protection: ConfigurationProtection::Secret,
            required: true,
            scope_policy: ConfigurationScopePolicy::CurrentScope,
        })
        .route_with_access(Method::Get, "/hello", AccessPolicy::public(), hello)
        .route_with_access(
            Method::Get,
            "/required-variable",
            AccessPolicy::public(),
            required_variable,
        );
}

pub fn descriptor() -> plugmatica_sdk::__private::plugmatica_protocol::PluginBackendDescriptor {
    let mut registry = PluginRegistry::new();
    register_plugin(&mut registry);
    registry.descriptor()
}
