//! Typed payload adaptation for guest operations and HTTP routes.
//!
//! The registry still owns the same host-visible operation keys, access policies,
//! contracts and invocation paths. Only JSON conversion is centralized here.

use crate::{Error, PluginContext, Request, Result};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{Map, Value};
use std::sync::Arc;

pub(crate) type RegisteredValueHandler =
    Arc<dyn Fn(PluginContext, Value) -> Result<Value> + Send + Sync>;

/// A typed command, query, job or provider handler with caller-owned input
/// error codes. The host still invokes the registered operation normally.
pub struct TypedOperation<I, O> {
    handler: fn(PluginContext, I) -> Result<O>,
    input_error: &'static str,
    input_message: Option<&'static str>,
    output_error: &'static str,
}

impl<I, O> TypedOperation<I, O> {
    /// Wraps a typed domain function without introducing an alternative operation.
    pub fn new(handler: fn(PluginContext, I) -> Result<O>) -> Self {
        Self {
            handler,
            input_error: "invalid_operation_input",
            input_message: None,
            output_error: "Unable to serialize operation response",
        }
    }

    /// Uses the existing domain-specific malformed-payload error code.
    pub fn input_error(mut self, code: &'static str) -> Self {
        self.input_error = code;
        self
    }

    /// Preserves an existing fixed malformed-input message instead of exposing
    /// the serializer diagnostic.
    pub fn input_message(mut self, message: &'static str) -> Self {
        self.input_message = Some(message);
        self
    }

    /// Uses the existing serialization error prefix (empty means no prefix).
    pub fn output_error(mut self, prefix: &'static str) -> Self {
        self.output_error = prefix;
        self
    }
}

impl<I, O> TypedOperation<I, O>
where
    I: DeserializeOwned + 'static,
    O: Serialize + 'static,
{
    pub(crate) fn into_handler(self) -> RegisteredValueHandler {
        Arc::new(move |context, payload| {
            let input = match self.input_message {
                Some(message) => serde_json::from_value(payload)
                    .map_err(|_| Error::bad_request(self.input_error, message))?,
                None => decode_payload(payload, self.input_error)?,
            };
            let output = (self.handler)(context, input)?;
            encode_payload(output, self.output_error)
        })
    }
}

/// Deserializes a value while retaining the caller's public error code.
pub fn decode_payload<T: DeserializeOwned>(payload: Value, error_code: &str) -> Result<T> {
    serde_json::from_value(payload)
        .map_err(|error| Error::bad_request(error_code, error.to_string()))
}

/// Serializes a value. An empty `error_prefix` preserves the raw serde error
/// message, rather than adding an SDK-specific message.
pub fn encode_payload<T: Serialize>(value: T, error_prefix: &str) -> Result<Value> {
    serde_json::to_value(value).map_err(|error| {
        if error_prefix.is_empty() {
            Error::internal(error.to_string())
        } else {
            Error::internal(format!("{error_prefix}: {error}"))
        }
    })
}

/// How an HTTP adapter constructs the existing JSON operation payload.
/// Path fields are applied **after** body fields so route identity wins.
#[derive(Clone, Copy, Debug)]
pub enum HttpInput {
    /// Send the JSON `null` value; no request body is required.
    None,
    /// Parse the request body using `Request::json` and its existing error codes.
    Body,
    /// Use the JSON body when present or `null` when absent; for existing
    /// handlers that deliberately accept body-less invocations.
    BodyOrNull,
    /// Project path parameters to named JSON fields.
    Path(&'static [(&'static str, &'static str)]),
    /// Parse an object body, then override its named fields from route parameters.
    BodyWithPath(&'static [(&'static str, &'static str)]),
}

impl HttpInput {
    pub(crate) fn payload(self, request: &Request) -> Result<Value> {
        match self {
            Self::None => Ok(Value::Null),
            Self::Body => request.json(),
            Self::BodyOrNull => Ok(request.body().cloned().unwrap_or(Value::Null)),
            Self::Path(fields) => Ok(Value::Object(path_fields(request, fields)?)),
            Self::BodyWithPath(fields) => {
                let mut body: Value = request.json()?;
                // Previously each caller indexed these request bodies as JSON
                // objects; report malformed types rather than panicking.
                let object = body.as_object_mut().ok_or_else(|| {
                    Error::bad_request("invalid_json_body", "Request JSON body must be an object")
                })?;
                object.extend(path_fields(request, fields)?);
                Ok(body)
            }
        }
    }
}

fn path_fields(request: &Request, fields: &[(&str, &str)]) -> Result<Map<String, Value>> {
    let mut value = Map::new();
    for &(field, param) in fields {
        value.insert(
            field.to_string(),
            Value::String(request.param(param)?.to_string()),
        );
    }
    Ok(value)
}
