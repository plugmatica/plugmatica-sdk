use plugmatica_protocol::PluginInvocationError;
use serde::Serialize;
use serde_json::Value;
use std::fmt;

/// Type alias for result.
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Debug)]
/// Public SDK type for error.
pub struct Error {
    code: String,
    message: String,
    status: Option<u16>,
    details: Option<Value>,
}

impl Error {
    /// Creates a new value.
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            status: None,
            details: None,
        }
    }

    /// Bad request.
    pub fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(code, message).status(400)
    }

    /// Creates a forbidden plugin error with a stable code and message.
    pub fn forbidden(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(code, message).status(403)
    }

    /// Not found.
    pub fn not_found(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(code, message).status(404)
    }

    /// Creates a conflict plugin error with a stable code and message.
    pub fn conflict(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(code, message).status(409)
    }

    /// Creates an internal plugin error from a message.
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("internal_error", message).status(500)
    }

    /// Wraps an error returned by the Plugmatica host boundary.
    pub fn host(error: PluginInvocationError) -> Self {
        Self {
            code: error.code,
            message: error.message,
            status: error.status,
            details: error.details,
        }
    }

    /// Returns the HTTP-style status associated with this error.
    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    /// Returns structured error details when the host supplied them.
    pub fn details<T: Serialize>(mut self, details: T) -> Self {
        self.details = serde_json::to_value(details).ok();
        self
    }

    /// Returns the stable machine-readable error code.
    pub fn code(&self) -> &str {
        &self.code
    }

    /// Returns the human-readable error message.
    pub fn message(&self) -> &str {
        &self.message
    }

    /// Status code.
    pub fn status_code(&self) -> Option<u16> {
        self.status
    }

    /// To protocol.
    pub fn to_protocol(&self) -> PluginInvocationError {
        PluginInvocationError {
            code: self.code.clone(),
            message: self.message.clone(),
            status: self.status,
            details: self.details.clone(),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}
