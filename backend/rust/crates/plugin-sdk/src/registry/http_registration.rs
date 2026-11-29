//! Existing HTTP route registration, including direct and command-backed paths.
//! Keep direct-route semantics distinct from command lifecycle dispatch.

use super::{PluginRegistry, ValueHandler};
use crate::route::{HttpHandler, Route};
use crate::{Error, HttpInput, Method, PluginContext, Request, Response, Result, StatusCode};
use plugmatica_protocol::AccessPolicy;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

impl PluginRegistry {
    /// Registers an HTTP route handler in the plugin descriptor.
    pub fn route(
        &mut self,
        method: Method,
        path: impl Into<String>,
        handler: HttpHandler,
    ) -> &mut Self {
        self.route_with_access(method, path, AccessPolicy::public(), handler)
    }

    /// Route with access.
    pub fn route_with_access(
        &mut self,
        method: Method,
        path: impl Into<String>,
        access: AccessPolicy,
        handler: HttpHandler,
    ) -> &mut Self {
        self.insert_route(method, path, access, handler);
        self
    }

    /// Adapts an existing value handler directly as an HTTP response without
    /// invoking a second host operation. Use only where the original route
    /// already called that domain function directly.
    pub fn route_value_with_access(
        &mut self,
        method: Method,
        path: impl Into<String>,
        access: AccessPolicy,
        input: HttpInput,
        status: StatusCode,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_route(method, path, access, move |context, request| {
            let payload = input.payload(&request)?;
            Response::new(status).json(handler(context, payload)?)
        });
        self
    }

    /// Adapts an HTTP route through the installed host command dispatch.
    /// This retains command authorization, hooks, event lifecycle and errors;
    /// it must not be replaced by a direct function call.
    pub fn route_command_with_access(
        &mut self,
        method: Method,
        path: impl Into<String>,
        access: AccessPolicy,
        input: HttpInput,
        status: StatusCode,
        command: impl Into<String>,
    ) -> &mut Self {
        let command = command.into();
        self.insert_route(method, path, access, move |context, request| {
            let payload = input.payload(&request)?;
            let result: Value =
                context
                    .plugins()
                    .command(context.plugin_key(), &command, payload)?;
            Response::new(status).json(result)
        });
        self
    }

    /// Registers a fully typed HTTP handler for JSON body input and JSON output.
    /// Domain handlers which need request headers or special transport behavior
    /// should continue using `route_with_access`.
    pub fn route_typed_with_access<I, O>(
        &mut self,
        method: Method,
        path: impl Into<String>,
        access: AccessPolicy,
        input: HttpInput,
        status: StatusCode,
        handler: fn(PluginContext, I) -> Result<O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.insert_route(method, path, access, move |context, request| {
            let value = input.payload(&request)?;
            let parsed = serde_json::from_value::<I>(value).map_err(|error| {
                Error::bad_request(
                    "invalid_json_body",
                    format!("Request JSON body is invalid: {error}"),
                )
            })?;
            Response::new(status).json(handler(context, parsed)?)
        });
        self
    }

    fn insert_route<F>(
        &mut self,
        method: Method,
        path: impl Into<String>,
        access: AccessPolicy,
        handler: F,
    ) where
        F: Fn(PluginContext, Request) -> Result<Response> + Send + Sync + 'static,
    {
        let path = path.into();
        let handler_name = format!("route:{}:{}", method.as_str(), path);
        match Route::new(method, path, handler_name, handler, access) {
            Ok(route) => {
                if self.routes.iter().any(|existing| {
                    existing.method() == route.method() && existing.shape() == route.shape()
                }) {
                    self.registration_errors.push(format!(
                        "duplicate or ambiguous plugin route '{} {}'",
                        route.method(),
                        route.shape()
                    ));
                } else {
                    self.routes.push(route);
                }
            }
            Err(error) => self.registration_errors.push(error),
        }
    }
}
