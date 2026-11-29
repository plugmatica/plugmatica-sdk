//! Canonical wire, ABI, execution-scope, and backend contract shared by the host
//! and plugin SDK.
//!
//! Protocol items may be reached through serialized tags, host calls, manifests,
//! or separately built plugins rather than ordinary Rust call sites.

#![deny(missing_docs)]

mod access;
mod activity;
mod backend;
mod blob;
mod configuration_variables;
mod connection_resources;
pub mod email_delivery;
mod entity_ref;
mod host_call;
mod invocation;
mod outbound_http;
mod relationships;
mod route;
mod sftp;
mod smtp;
mod workflow;
mod workflow_definition;
mod workflow_error;
mod workflow_nodes;
mod workflow_resources;

pub use access::*;
pub use activity::*;
pub use backend::*;
pub use blob::*;
pub use configuration_variables::*;
pub use connection_resources::*;
pub use email_delivery::*;
pub use entity_ref::*;
pub use host_call::*;
pub use invocation::*;
pub use outbound_http::*;
pub use relationships::*;
pub use route::{
    normalize_plugin_http_method, PluginRouteMatch, PluginRoutePattern,
    SUPPORTED_PLUGIN_HTTP_METHODS,
};
pub use sftp::*;
pub use smtp::*;
pub use workflow::*;
pub use workflow_definition::*;
pub use workflow_error::*;
pub use workflow_nodes::*;
pub use workflow_resources::*;

/// Current package/host protocol implemented by this runtime and SDK.
pub const PLUGIN_PROTOCOL_VERSION: &str = "1.0";

/// Generic invocation ABI used by commands, queries, hooks, events, providers,
/// jobs and HTTP routes. Invocation results use an explicitly tagged wire
/// representation; the host and SDK accept only this current ABI.
pub const PLUGIN_INVOCATION_ABI_VERSION: u32 = 1;

/// Version of the guest -> host service-call imports.
pub const PLUGIN_HOST_CALL_ABI_VERSION: u32 = 1;

/// Full backend descriptor schema version.
pub const PLUGIN_DESCRIPTOR_VERSION: u32 = 1;
