use crate::{Error, PluginContext, Result};
use plugmatica_protocol::{HostCallRequest, OutboundSmtpRequest, OutboundSmtpResponse};

#[derive(Clone)]
/// Host-mediated SMTP submission client; no socket or credentials reach WASM.
pub struct OutboundSmtpClient {
    pub(crate) _context: PluginContext,
}

impl OutboundSmtpClient {
    /// Submits one email. The native host validates Connection ownership, scope,
    /// manifest grants and compulsory TLS before opening the SMTP session.
    pub fn send(&self, request: OutboundSmtpRequest) -> Result<OutboundSmtpResponse> {
        let errors = request.validation_errors();
        if !errors.is_empty() {
            return Err(Error::bad_request(
                "invalid_smtp_request",
                errors.join("; "),
            ));
        }
        let response = crate::host_abi::host_call(HostCallRequest::OutboundSmtp { request })?;
        serde_json::from_value(response.value.unwrap_or_default())
            .map_err(|error| Error::internal(format!("Invalid outbound SMTP response: {error}")))
    }
}
