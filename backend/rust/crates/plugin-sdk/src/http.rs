use crate::{Error, Method, Result};
use plugmatica_protocol::{PluginHttpRequest, PluginHttpResponse};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::{collections::HashMap, str::FromStr};

#[derive(Clone, Debug)]
/// Request payload for .
pub struct Request {
    method: Method,
    path: String,
    query: Option<String>,
    body: Option<Value>,
    headers: std::collections::BTreeMap<String, String>,
    params: HashMap<String, String>,
}

impl Request {
    pub(crate) fn from_protocol(request: PluginHttpRequest) -> Result<Self> {
        let method = Method::parse(&request.method)
            .map_err(|message| Error::bad_request("invalid_method", message))?;
        Ok(Self {
            method,
            path: request.path,
            query: request.query,
            body: request.body,
            headers: request.headers,
            params: HashMap::new(),
        })
    }

    pub(crate) fn set_params(&mut self, params: HashMap<String, String>) {
        self.params = params;
    }

    /// Returns the normalized request method.
    pub fn method(&self) -> Method {
        self.method
    }
    /// Returns the normalized request path.
    pub fn path(&self) -> &str {
        &self.path
    }
    /// Raw query.
    pub fn raw_query(&self) -> Option<&str> {
        self.query.as_deref()
    }
    /// Returns the raw request body bytes.
    pub fn body(&self) -> Option<&Value> {
        self.body.as_ref()
    }
    /// Returns the first request header value for the supplied name.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.trim().to_ascii_lowercase())
            .map(String::as_str)
    }

    /// Deserializes the request body as JSON.
    pub fn json<T: DeserializeOwned>(&self) -> Result<T> {
        let value = self.body.clone().ok_or_else(|| {
            Error::bad_request("missing_json_body", "Request does not contain a JSON body")
        })?;
        serde_json::from_value(value).map_err(|error| {
            Error::bad_request(
                "invalid_json_body",
                format!("Request JSON body is invalid: {error}"),
            )
        })
    }

    /// Deserializes the request query string into the requested type.
    pub fn query<T: DeserializeOwned>(&self) -> Result<T> {
        serde_urlencoded::from_str(self.query.as_deref().unwrap_or_default()).map_err(|error| {
            Error::bad_request(
                "invalid_query",
                format!("Request query is invalid: {error}"),
            )
        })
    }

    /// Returns a captured route parameter by name.
    pub fn param(&self, name: &str) -> Result<&str> {
        self.params.get(name).map(String::as_str).ok_or_else(|| {
            Error::bad_request(
                "missing_path_parameter",
                format!("Route parameter '{name}' is not available"),
            )
        })
    }

    /// Param parse.
    pub fn param_parse<T>(&self, name: &str) -> Result<T>
    where
        T: FromStr,
        T::Err: std::fmt::Display,
    {
        self.param(name)?.parse::<T>().map_err(|error| {
            Error::bad_request(
                "invalid_path_parameter",
                format!("Route parameter '{name}' is invalid: {error}"),
            )
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
/// Public SDK type for status code.
pub struct StatusCode(u16);

impl StatusCode {
    /// Public constant for ok.
    pub const OK: Self = Self(200);
    /// Public constant for created.
    pub const CREATED: Self = Self(201);
    /// Public constant for accepted.
    pub const ACCEPTED: Self = Self(202);
    /// Public constant for no content.
    pub const NO_CONTENT: Self = Self(204);
    /// Public constant for bad request.
    pub const BAD_REQUEST: Self = Self(400);
    /// Public constant for unauthorized.
    pub const UNAUTHORIZED: Self = Self(401);
    /// Public constant for forbidden.
    pub const FORBIDDEN: Self = Self(403);
    /// Public constant for not found.
    pub const NOT_FOUND: Self = Self(404);
    /// Public constant for method not allowed.
    pub const METHOD_NOT_ALLOWED: Self = Self(405);
    /// Public constant for conflict.
    pub const CONFLICT: Self = Self(409);
    /// Public constant for unprocessable entity.
    pub const UNPROCESSABLE_ENTITY: Self = Self(422);
    /// Public constant for too many requests.
    pub const TOO_MANY_REQUESTS: Self = Self(429);
    /// Public constant for internal server error.
    pub const INTERNAL_SERVER_ERROR: Self = Self(500);
    /// Public constant for bad gateway.
    pub const BAD_GATEWAY: Self = Self(502);
    /// Public constant for service unavailable.
    pub const SERVICE_UNAVAILABLE: Self = Self(503);

    /// Creates a new value.
    pub fn new(value: u16) -> Result<Self> {
        if (200..=299).contains(&value)
            || (400..=499).contains(&value)
            || (500..=599).contains(&value)
        {
            Ok(Self(value))
        } else {
            Err(Error::internal(format!(
                "Plugin response status {value} is not allowed"
            )))
        }
    }

    /// Returns u16 for this value.
    pub const fn as_u16(self) -> u16 {
        self.0
    }
}

#[derive(Clone, Debug)]
/// Response payload for .
pub struct Response {
    status: StatusCode,
    body: Value,
    headers: std::collections::BTreeMap<String, String>,
}

impl Response {
    /// Creates a new value.
    pub fn new(status: StatusCode) -> Self {
        Self {
            status,
            body: Value::Null,
            headers: Default::default(),
        }
    }
    /// Creates an empty 200 OK response.
    pub fn ok() -> Self {
        Self::new(StatusCode::OK)
    }
    /// Creates an empty 201 Created response.
    pub fn created() -> Self {
        Self::new(StatusCode::CREATED)
    }
    /// Creates an empty 202 Accepted response.
    pub fn accepted() -> Self {
        Self::new(StatusCode::ACCEPTED)
    }
    /// No content.
    pub fn no_content() -> Self {
        Self::new(StatusCode::NO_CONTENT)
    }
    /// Creates an empty response with the supplied status code.
    pub fn status(value: u16) -> Result<Self> {
        Ok(Self::new(StatusCode::new(value)?))
    }

    /// Creates a JSON response with the supplied status code.
    pub fn json<T: Serialize>(mut self, value: T) -> Result<Self> {
        self.body = serde_json::to_value(value)
            .map_err(|error| Error::internal(format!("Unable to serialize response: {error}")))?;
        Ok(self)
    }

    /// With body.
    pub fn with_body(mut self, value: Value) -> Self {
        self.body = value;
        self
    }
    /// Sets the HTTP `Allow` header on this response.
    pub fn allow(mut self, methods: impl IntoIterator<Item = impl AsRef<str>>) -> Self {
        let value = methods
            .into_iter()
            .map(|method| method.as_ref().trim().to_ascii_uppercase())
            .filter(|method| !method.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
        self.headers.insert("allow".to_string(), value);
        self
    }
    /// Retry after seconds.
    pub fn retry_after_seconds(mut self, seconds: u64) -> Self {
        self.headers
            .insert("retry-after".to_string(), seconds.to_string());
        self
    }
    /// Status code.
    pub fn status_code(&self) -> StatusCode {
        self.status
    }
    /// Returns the raw response body bytes.
    pub fn body(&self) -> &Value {
        &self.body
    }
    /// Returns all response headers.
    pub fn headers(&self) -> &std::collections::BTreeMap<String, String> {
        &self.headers
    }
    pub(crate) fn into_protocol(self) -> PluginHttpResponse {
        PluginHttpResponse {
            status: self.status.as_u16(),
            body: self.body,
            headers: self.headers,
        }
    }
}
