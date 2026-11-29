use crate::{Error, Result};
use plugmatica_protocol::{HostCallRequest, OutboundHttpRequest, OutboundHttpResponse};

/// Capability-checked client for host-mediated outbound HTTPS.
///
/// The host validates the manifest allowlist, resolves and pins public DNS
/// addresses, reauthorizes redirects and applies transfer limits. Large
/// request and response content should use the blob body modes.
#[derive(Clone)]
pub struct OutboundHttpClient {
    pub(crate) _context: crate::PluginContext,
}

impl OutboundHttpClient {
    /// Sends a capability-authorized outbound HTTP request through the host.
    pub fn send(&self, request: OutboundHttpRequest) -> Result<OutboundHttpResponse> {
        let validation_errors = request.validation_errors();
        if !validation_errors.is_empty() {
            return Err(Error::bad_request(
                "invalid_outbound_http_request",
                validation_errors.join("; "),
            ));
        }
        let response = crate::host_abi::host_call(HostCallRequest::OutboundHttp { request })?;
        let value = response
            .value
            .ok_or_else(|| Error::internal("Host omitted outbound HTTP response"))?;
        serde_json::from_value(value)
            .map_err(|error| Error::internal(format!("Invalid outbound HTTP response: {error}")))
    }
}

#[cfg(test)]
#[path = "../tests/unit/outbound_http.rs"]
mod tests;
