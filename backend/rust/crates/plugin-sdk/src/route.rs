use crate::{Method, Request, Response, Result};
use plugmatica_protocol::{BackendRouteDescriptor, PluginRoutePattern};
use std::sync::Arc;

/// Type alias for HTTP handler.
pub type HttpHandler = fn(crate::PluginContext, Request) -> Result<Response>;

#[derive(Clone)]
pub(crate) struct Route {
    method: Method,
    handler_name: String,
    handler: Arc<dyn Fn(crate::PluginContext, Request) -> Result<Response> + Send + Sync>,
    pattern: PluginRoutePattern,
    access: plugmatica_protocol::AccessPolicy,
}

impl Route {
    /// Creates a new value.
    pub fn new(
        method: Method,
        path: impl Into<String>,
        handler_name: impl Into<String>,
        handler: impl Fn(crate::PluginContext, Request) -> Result<Response> + Send + Sync + 'static,
        access: plugmatica_protocol::AccessPolicy,
    ) -> std::result::Result<Self, String> {
        let path = path.into();
        let pattern = PluginRoutePattern::parse(&path)?;
        let handler_name = normalize_handler_name(handler_name.into())?;
        Ok(Self {
            method,
            handler_name,
            handler: Arc::new(handler),
            pattern,
            access,
        })
    }

    /// Performs the `method` operation exposed by `Route`.
    pub fn method(&self) -> Method {
        self.method
    }
    /// Performs the `shape` operation exposed by `Route`.
    pub fn shape(&self) -> &str {
        self.pattern.shape()
    }
    /// Performs the `handler` operation exposed by `Route`.
    pub fn handler(
        &self,
    ) -> &(dyn Fn(crate::PluginContext, Request) -> Result<Response> + Send + Sync) {
        &*self.handler
    }
    /// Match path.
    pub fn match_path(&self, path: &str) -> Option<plugmatica_protocol::PluginRouteMatch> {
        self.pattern.match_path(path)
    }
    /// Performs the `descriptor` operation exposed by `Route`.
    pub fn descriptor(&self) -> BackendRouteDescriptor {
        BackendRouteDescriptor {
            method: self.method.as_str().to_string(),
            path: self.pattern.path().to_string(),
            handler: self.handler_name.clone(),
            access: self.access.clone(),
        }
    }
}

fn normalize_handler_name(value: String) -> std::result::Result<String, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err("plugin route handler name cannot be empty".to_string());
    }
    if value.chars().any(char::is_control) {
        return Err("plugin route handler name contains control characters".to_string());
    }
    Ok(value.to_string())
}
