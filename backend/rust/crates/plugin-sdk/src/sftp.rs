use crate::{Error, PluginContext, Result};
use plugmatica_protocol::{HostCallRequest, OutboundSftpRequest, OutboundSftpResponse};

#[derive(Clone)]
/// Client for invoking outbound SFTP host services.
pub struct OutboundSftpClient {
    pub(crate) _context: PluginContext,
}

impl OutboundSftpClient {
    /// Executes one host-mediated SFTP operation. Connection ownership, operation and
    /// every remote path are independently checked by the runtime.
    pub fn execute(&self, request: OutboundSftpRequest) -> Result<OutboundSftpResponse> {
        let errors = request.validation_errors();
        if !errors.is_empty() {
            return Err(Error::bad_request(
                "invalid_sftp_request",
                errors.join("; "),
            ));
        }
        let response = crate::host_abi::host_call(HostCallRequest::OutboundSftp { request })?;
        serde_json::from_value(response.value.unwrap_or_default())
            .map_err(|error| Error::internal(format!("Invalid outbound SFTP response: {error}")))
    }
}
