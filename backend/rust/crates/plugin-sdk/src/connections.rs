use crate::{Error, Result};
use plugmatica_protocol::{HostCallRequest, ManagedConnection, WorkflowManagedResourceRef};
use serde::de::DeserializeOwned;

/// Read-only access to host-managed Connections owned by this plugin.
///
/// The host resolves opaque Connection PIDs in the current execution scope.
/// Secret values are never returned through this API.
#[derive(Clone)]
pub struct ConnectionsClient {
    pub(crate) _context: crate::PluginContext,
}

impl ConnectionsClient {
    /// Resolves one enabled Connection and returns its non-secret configuration.
    pub fn get(&self, connection: WorkflowManagedResourceRef) -> Result<ManagedConnection> {
        connection
            .validate()
            .map_err(|error| Error::bad_request("invalid_connection_reference", error))?;
        let response = crate::host_abi::host_call(HostCallRequest::ConnectionGet { connection })?;
        let value = response
            .value
            .ok_or_else(|| Error::internal("Host omitted managed Connection response"))?;
        serde_json::from_value(value).map_err(|error| {
            Error::internal(format!("Invalid managed Connection response: {error}"))
        })
    }

    /// Tries to resolve one enabled Connection owned by this plugin.
    ///
    /// `None` means the opaque reference is missing, disabled, outside the current scope or owned
    /// by another plugin. No foreign Connection metadata is disclosed. This is useful for public
    /// provider-point fan-out where independent provider packages need to decline references they
    /// do not own.
    pub fn try_get(
        &self,
        connection: WorkflowManagedResourceRef,
    ) -> Result<Option<ManagedConnection>> {
        connection
            .validate()
            .map_err(|error| Error::bad_request("invalid_connection_reference", error))?;
        let response =
            crate::host_abi::host_call(HostCallRequest::ConnectionTryGet { connection })?;
        match response.value {
            None | Some(serde_json::Value::Null) => Ok(None),
            Some(value) => serde_json::from_value(value).map(Some).map_err(|error| {
                Error::internal(format!("Invalid managed Connection response: {error}"))
            }),
        }
    }

    /// Resolves an enabled, caller-owned Connection only when both its exact
    /// source-less type and host transport match this provider. A missing,
    /// disabled, foreign or mismatched Connection returns `None`, allowing a
    /// provider to decline without reading configuration or attempting egress.
    ///
    /// Host errors and invalid references remain errors, not provider declines.
    pub fn try_get_matching(
        &self,
        connection: WorkflowManagedResourceRef,
        resource_type: &str,
        transport: &str,
    ) -> Result<Option<ManagedConnection>> {
        Ok(self.try_get(connection)?.filter(|managed| {
            managed.resource_type == resource_type && managed.transport == transport
        }))
    }

    /// Resolves a matching Connection and deserializes only its non-secret
    /// configuration. A non-matching Connection is never decoded. The caller
    /// supplies its existing domain-specific malformed-config error mapping;
    /// schema/region/credential policies stay with the owning provider/host.
    pub fn try_get_matching_config<T: DeserializeOwned>(
        &self,
        connection: WorkflowManagedResourceRef,
        resource_type: &str,
        transport: &str,
        invalid_config: impl FnOnce(serde_json::Error) -> Error,
    ) -> Result<Option<T>> {
        self.try_get_matching(connection, resource_type, transport)?
            .map(|managed| serde_json::from_value(managed.config).map_err(invalid_config))
            .transpose()
    }
}
