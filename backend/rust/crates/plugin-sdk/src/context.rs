use crate::{
    entity::{ForeignEntityRepository, Repository},
    Error, PluginEntity, Result,
};
use plugmatica_protocol::{
    HostCallRequest, PluginActor, PluginExecutionScope, PluginInvocationContext,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, marker::PhantomData};

#[derive(Clone, Debug)]
/// Public SDK type for plugin context.
pub struct PluginContext {
    inner: PluginInvocationContext,
}

impl PluginContext {
    pub(crate) fn new(inner: PluginInvocationContext) -> Self {
        Self { inner }
    }

    /// Plugin key.
    pub fn plugin_key(&self) -> &str {
        &self.inner.plugin_key
    }

    /// Plugin version.
    pub fn plugin_version(&self) -> &str {
        &self.inner.plugin_version
    }

    /// Returns the actor associated with the current plugin invocation.
    pub fn actor(&self) -> &PluginActor {
        &self.inner.actor
    }

    /// Returns the actor's persistent identifier, or the caller's error when
    /// no usable PID was supplied. This does NOT assert an actor kind or an
    /// authorization scope; callers requiring a user/guest must check kind
    /// separately, and host policy remains authoritative.
    pub fn require_actor_pid(&self, missing: Error) -> Result<String> {
        self.actor()
            .pid
            .as_ref()
            .filter(|pid| !pid.trim().is_empty())
            .cloned()
            .ok_or(missing)
    }

    /// Requires an exact actor kind while leaving PID and permission checks
    /// independent. Used for paths such as guest-only kiosk interactions.
    pub fn require_actor_kind(&self, expected: &str, wrong_kind: Error) -> Result<()> {
        if self.actor().kind.as_deref() == Some(expected) {
            Ok(())
        } else {
            Err(wrong_kind)
        }
    }

    /// Returns the execution scope associated with the current invocation.
    pub fn scope(&self) -> &PluginExecutionScope {
        &self.inner.scope
    }

    /// Invocation id.
    pub fn invocation_id(&self) -> &str {
        &self.inner.invocation_id
    }

    /// Correlation id.
    pub fn correlation_id(&self) -> &str {
        &self.inner.correlation_id
    }

    /// Returns the current nested plugin-call depth.
    pub fn depth(&self) -> u16 {
        self.inner.depth
    }

    /// Current UTC time through ObjectRead. Requires the declared
    /// object_read capability for clock.now.
    pub fn now(&self) -> Result<String> {
        self.objects().read("clock", "now", Value::Null)
    }

    /// Returns the managed-entity data client for this invocation.
    pub fn data(&self) -> DataClient {
        DataClient {
            context: self.clone(),
        }
    }

    /// Cross-plugin dynamic entity contract.
    pub fn entities(
        &self,
        plugin: impl Into<String>,
        entity: impl Into<String>,
    ) -> ForeignEntityRepository {
        ForeignEntityRepository::new(plugin, entity)
    }

    /// Returns the event publishing client for this invocation.
    pub fn events(&self) -> EventClient {
        EventClient {
            _context: self.clone(),
        }
    }

    /// Returns the cross-plugin invocation client for this invocation.
    pub fn plugins(&self) -> PluginClient {
        PluginClient {
            _context: self.clone(),
        }
    }
    /// Host-owned platform objects exposed through capability-checked read APIs.
    ///
    /// Unlike `data()`/`entities()`, these objects are not plugin-owned entity
    /// storage. The runtime resolves the resource and operation and MUST enforce
    /// the calling plugin's declared `object_read` capability before returning
    /// any data.
    pub fn objects(&self) -> ObjectClient {
        ObjectClient {
            _context: self.clone(),
        }
    }

    /// Durable runtime notifications for authenticated users. Publication is
    /// host-mediated and requires exact `object_write` capability grants for
    /// `notifications.publish_self` and/or `notifications.publish_user`.
    pub fn notifications(&self) -> NotificationClient {
        NotificationClient {
            _context: self.clone(),
        }
    }

    /// Host-managed binary content owned by this plugin in the current
    /// execution scope.
    pub fn blobs(&self) -> crate::BlobClient {
        crate::BlobClient {
            _context: self.clone(),
        }
    }

    /// Returns the read-only client for host-managed Connections owned by this plugin.
    /// Secret values remain inside the trusted host boundary.
    pub fn connections(&self) -> crate::ConnectionsClient {
        crate::ConnectionsClient {
            _context: self.clone(),
        }
    }

    /// Host-mediated outbound HTTPS. The plugin manifest must grant the exact
    /// destination host and method; raw sockets are never exposed to WASM.
    pub fn http(&self) -> crate::OutboundHttpClient {
        crate::OutboundHttpClient {
            _context: self.clone(),
        }
    }

    /// Host-mediated SFTP through an administrator-owned Connection selected by opaque managed-resource PID.
    pub fn sftp(&self) -> crate::OutboundSftpClient {
        crate::OutboundSftpClient {
            _context: self.clone(),
        }
    }

    /// Host-mediated authenticated SMTP using a managed Connection and required TLS.
    pub fn smtp(&self) -> crate::OutboundSmtpClient {
        crate::OutboundSmtpClient {
            _context: self.clone(),
        }
    }

    /// Read host-managed, plugin-declared configuration values for this scope.
    /// Secret values are never exposed to frontend APIs; only the declaring
    /// plugin gets them through this host boundary.
    pub fn variables(&self) -> ConfigurationVariablesClient {
        ConfigurationVariablesClient {
            _context: self.clone(),
        }
    }

    /// Returns the plugin settings client for this invocation.
    pub fn settings(&self) -> SettingsClient {
        SettingsClient {
            _context: self.clone(),
        }
    }

    /// Plugin-specific preferences for the current authenticated user. The
    /// runtime derives the user identity from the invocation actor and rejects
    /// this client for non-user actors. Plugins cannot target another user.
    pub fn user_settings(&self) -> UserSettingsClient {
        UserSettingsClient {
            _context: self.clone(),
        }
    }

    /// Returns the managed secret client for this invocation.
    pub fn secrets(&self) -> SecretsClient {
        SecretsClient {
            _context: self.clone(),
        }
    }

    /// Returns the background-job client for this invocation.
    pub fn jobs(&self) -> JobsClient {
        JobsClient {
            _context: self.clone(),
        }
    }

    /// Trusted host workflows granted through exact `workflow_execute`
    /// capabilities in this plugin's manifest.
    pub fn workflows(&self) -> crate::WorkflowClient {
        crate::WorkflowClient {
            _context: self.clone(),
        }
    }

    /// Returns the structured logger for this invocation.
    pub fn log(&self) -> Logger {
        Logger {
            _context: self.clone(),
        }
    }
}

#[derive(Clone)]
/// Client for invoking data host services.
pub struct DataClient {
    context: PluginContext,
}

impl DataClient {
    /// Creates a typed repository for the requested plugin entity.
    pub fn repository<E: PluginEntity>(&self) -> Repository<E> {
        Repository {
            context: self.context.clone(),
            _entity: PhantomData,
        }
    }
}

#[derive(Clone)]
/// Client for invoking event host services.
pub struct EventClient {
    _context: PluginContext,
}

impl EventClient {
    /// Publishes an event owned by the current plugin.
    pub fn publish<T: Serialize>(&self, event: impl Into<String>, payload: T) -> Result<()> {
        let payload = serde_json::to_value(payload).map_err(|error| {
            crate::Error::bad_request("invalid_event_payload", error.to_string())
        })?;
        crate::host_abi::host_call(HostCallRequest::EventPublish {
            event: event.into(),
            payload,
        })?;
        Ok(())
    }

    /// Publishes a trusted platform-owned event. This is separate from plugin
    /// domain events and requires an exact `event_emit` capability.
    pub fn publish_platform<T: Serialize>(
        &self,
        event: impl Into<String>,
        payload: T,
    ) -> Result<()> {
        let payload = serde_json::to_value(payload).map_err(|error| {
            crate::Error::bad_request("invalid_platform_event_payload", error.to_string())
        })?;
        crate::host_abi::host_call(HostCallRequest::PlatformEventPublish {
            event: event.into(),
            payload,
        })?;
        Ok(())
    }
}

#[derive(Clone)]
/// Client for invoking plugin host services.
pub struct PluginClient {
    _context: PluginContext,
}

impl PluginClient {
    /// Invokes a command exposed by another plugin.
    pub fn command<I: Serialize, O: DeserializeOwned>(
        &self,
        plugin: impl Into<String>,
        command: impl Into<String>,
        input: I,
    ) -> Result<O> {
        let payload = serde_json::to_value(input).map_err(|error| {
            crate::Error::bad_request("invalid_command_payload", error.to_string())
        })?;
        let response = crate::host_abi::host_call(HostCallRequest::PluginCommand {
            plugin: plugin.into(),
            command: command.into(),
            payload,
        })?;
        decode_value(response.value)
    }

    /// Invokes a query exposed by another plugin.
    pub fn query<I: Serialize, O: DeserializeOwned>(
        &self,
        plugin: impl Into<String>,
        query: impl Into<String>,
        input: I,
    ) -> Result<O> {
        let payload = serde_json::to_value(input).map_err(|error| {
            crate::Error::bad_request("invalid_query_payload", error.to_string())
        })?;
        let response = crate::host_abi::host_call(HostCallRequest::PluginQuery {
            plugin: plugin.into(),
            query: query.into(),
            payload,
        })?;
        decode_value(response.value)
    }

    /// Invokes a declared operation on a plugin-defined custom backend
    /// surface. Custom surfaces retain normal dependencies, access policies,
    /// actor scopes and operation hooks.
    pub fn custom<I: Serialize, O: DeserializeOwned>(
        &self,
        plugin: impl Into<String>,
        surface: impl Into<String>,
        operation: impl Into<String>,
        input: I,
    ) -> Result<O> {
        let payload = serde_json::to_value(input).map_err(|error| {
            crate::Error::bad_request("invalid_custom_payload", error.to_string())
        })?;
        let response = crate::host_abi::host_call(HostCallRequest::PluginCustom {
            plugin: plugin.into(),
            surface: surface.into(),
            operation: operation.into(),
            payload,
        })?;
        decode_value(response.value)
    }

    /// Resolves every contribution to a provider point declared with
    /// `multiple = true`, preserving the host-defined contribution order.
    pub fn providers<I: Serialize, O: DeserializeOwned>(
        &self,
        plugin: impl Into<String>,
        provider: impl Into<String>,
        input: I,
    ) -> Result<Vec<O>> {
        let value = resolve_provider_values(plugin, provider, input)?;
        serde_json::from_value(value)
            .map_err(|error| crate::Error::internal(format!("Invalid provider result: {error}")))
    }

    /// Resolves a provider point declared with `multiple = false`.
    ///
    /// A missing contribution is represented as `None`. More than one result
    /// is rejected defensively by the SDK as well as by the host runtime.
    pub fn provider<I: Serialize, O: DeserializeOwned>(
        &self,
        plugin: impl Into<String>,
        provider: impl Into<String>,
        input: I,
    ) -> Result<Option<O>> {
        let value = resolve_provider_values(plugin, provider, input)?;
        let mut values = value.as_array().cloned().ok_or_else(|| {
            crate::Error::internal("Invalid single-provider result: expected an array")
        })?;
        match values.len() {
            0 => Ok(None),
            1 => serde_json::from_value(values.remove(0))
                .map(Some)
                .map_err(|error| {
                    crate::Error::internal(format!("Invalid single-provider result: {error}"))
                }),
            count => Err(crate::Error::internal(format!(
                "Invalid single-provider result: host returned {count} contributions"
            ))),
        }
    }
}

fn resolve_provider_values<I: Serialize>(
    plugin: impl Into<String>,
    provider: impl Into<String>,
    input: I,
) -> Result<Value> {
    let payload = serde_json::to_value(input).map_err(|error| {
        crate::Error::bad_request("invalid_provider_payload", error.to_string())
    })?;
    let response = crate::host_abi::host_call(HostCallRequest::ProviderResolve {
        plugin: plugin.into(),
        provider: provider.into(),
        payload,
    })?;
    Ok(response.value.unwrap_or(Value::Array(Vec::new())))
}

#[derive(Clone, Debug, Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
/// Supported notification kind values.
pub enum NotificationKind {
    /// `NotificationKind` variant representing info.
    Info,
    /// `NotificationKind` variant representing success.
    Success,
    /// `NotificationKind` variant representing warning.
    Warning,
    /// Runs when the target operation fails.
    Error,
}

#[derive(Clone, Debug, Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
/// Public SDK type for notification input.
pub struct NotificationInput {
    /// Kind discriminator for this value.
    pub kind: NotificationKind,
    /// Human-readable title.
    pub title: String,
    #[serde(default)]
    /// Optional human-readable description.
    pub description: Option<String>,
    #[serde(default)]
    /// Action label carried by `NotificationInput`.
    pub action_label: Option<String>,
    #[serde(default)]
    /// Action path carried by `NotificationInput`.
    pub action_path: Option<String>,
    #[serde(default)]
    /// Idempotency key carried by `NotificationInput`.
    pub idempotency_key: Option<String>,
}

#[derive(Clone, Debug, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
/// Public SDK type for published notification.
pub struct PublishedNotification {
    /// Stable identifier for this value.
    pub id: String,
}

#[derive(Clone)]
/// Client for invoking notification host services.
pub struct NotificationClient {
    _context: PluginContext,
}

impl NotificationClient {
    /// Publish a notification to the current authenticated user. Background,
    /// system and guest actors are rejected by the host even when a plugin
    /// mistakenly declares the capability.
    pub fn publish_self(&self, notification: NotificationInput) -> Result<PublishedNotification> {
        ObjectClient {
            _context: self._context.clone(),
        }
        .write("notifications", "publish_self", notification)
    }

    /// Publish to an explicit runtime user PID. This is intentionally a
    /// stronger capability than `publish_self`; manifests must grant the exact
    /// `publish_user` operation.
    pub fn publish_user(
        &self,
        user_pid: impl Into<String>,
        notification: NotificationInput,
    ) -> Result<PublishedNotification> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct PublishUserRequest {
            user_pid: String,
            notification: NotificationInput,
        }

        ObjectClient {
            _context: self._context.clone(),
        }
        .write(
            "notifications",
            "publish_user",
            PublishUserRequest {
                user_pid: user_pid.into(),
                notification,
            },
        )
    }
}

#[derive(Clone)]
/// Client for invoking object host services.
pub struct ObjectClient {
    _context: PluginContext,
}

impl ObjectClient {
    /// Reads a host-owned platform object.
    ///
    /// `resource` selects a host-owned namespace.
    /// `operation` selects a read operation exposed by that resource.
    /// `input` is serialized as the operation payload.
    ///
    /// Resource names, operations and returned schemas are defined by the host
    /// object provider registered by the runtime composition layer.
    ///
    /// Authorization is host-owned. The guest SDK only transports the request;
    /// the runtime must reject resources the plugin is not permitted to read.
    pub fn read<I: Serialize, O: DeserializeOwned>(
        &self,
        resource: impl Into<String>,
        operation: impl Into<String>,
        input: I,
    ) -> Result<O> {
        let payload = serde_json::to_value(input).map_err(|error| {
            crate::Error::bad_request(
                "invalid_object_read_payload",
                format!("Object-read payload is invalid: {error}"),
            )
        })?;

        let response = crate::host_abi::host_call(HostCallRequest::ObjectRead {
            resource: resource.into(),
            operation: operation.into(),
            payload,
        })?;

        decode_value(response.value)
    }

    /// Mutates a host-owned platform object.
    ///
    /// `resource` and `operation` are authorized independently by the host.
    /// The calling plugin must declare an `object_write` capability for the
    /// resource and include the exact operation in its allowlist. The host also
    /// rejects writes from read-only query and provider invocations.
    pub fn write<I: Serialize, O: DeserializeOwned>(
        &self,
        resource: impl Into<String>,
        operation: impl Into<String>,
        input: I,
    ) -> Result<O> {
        let payload = serde_json::to_value(input).map_err(|error| {
            crate::Error::bad_request(
                "invalid_object_write_payload",
                format!("Object-write payload is invalid: {error}"),
            )
        })?;

        let response = crate::host_abi::host_call(HostCallRequest::ObjectWrite {
            resource: resource.into(),
            operation: operation.into(),
            payload,
        })?;

        decode_value(response.value)
    }
}

#[derive(Clone, Debug, PartialEq)]
/// Public SDK type for versioned setting.
pub struct VersionedSetting<T> {
    /// Payload value.
    pub value: T,
    /// Optimistic-concurrency revision.
    pub revision: i64,
}

impl<T: Serialize> VersionedSetting<T> {
    /// Serialize an object-valued setting as its existing fields plus `revision`.
    /// Useful for endpoints whose public response is a flat policy object, rather
    /// than an envelope. Reject a colliding field instead of losing the host's
    /// authoritative revision. Other endpoints can keep their own response shape.
    pub fn into_flattened_json(self) -> Result<Value> {
        let mut value = serde_json::to_value(self.value).map_err(|error| {
            crate::Error::internal(format!("Invalid setting response: {error}"))
        })?;
        let Value::Object(fields) = &mut value else {
            return Err(crate::Error::internal("Setting response must be an object"));
        };
        if fields.contains_key("revision") {
            return Err(crate::Error::internal(
                "Setting response already contains revision",
            ));
        }
        fields.insert("revision".into(), self.revision.into());
        Ok(value)
    }
}

// Both plugin and current-user settings carry the same wire type. Their host
// operations (and error descriptions) are intentionally distinct, but decoding
// has one owner so malformed stored values always fail rather than defaulting.
fn decode_stored_setting<T: DeserializeOwned>(
    value: Value,
    wire_error: &str,
    value_error: &str,
) -> Result<VersionedSetting<T>> {
    let wire: plugmatica_protocol::StoredSettingWire = serde_json::from_value(value)
        .map_err(|error| crate::Error::internal(format!("{wire_error}: {error}")))?;
    let value = serde_json::from_value(wire.value)
        .map_err(|error| crate::Error::internal(format!("{value_error}: {error}")))?;
    Ok(VersionedSetting {
        value,
        revision: wire.revision,
    })
}

fn validate_expected_setting_revision(revision: i64) -> Result<()> {
    if revision < 0 {
        return Err(crate::Error::bad_request(
            "invalid_setting_revision",
            "Setting revision must be zero or greater",
        ));
    }
    Ok(())
}

#[derive(Clone)]
/// Client for invoking settings host services.
pub struct SettingsClient {
    _context: PluginContext,
}

impl SettingsClient {
    /// Reads a plugin setting and deserializes its value.
    pub fn get<T: DeserializeOwned>(&self, key: impl Into<String>) -> Result<Option<T>> {
        let response = crate::host_abi::host_call(HostCallRequest::SettingGet { key: key.into() })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => serde_json::from_value(value)
                .map(Some)
                .map_err(|error| crate::Error::internal(format!("Invalid setting value: {error}"))),
        }
    }

    /// Stores a plugin setting for the current execution scope.
    pub fn set<T: Serialize>(&self, key: impl Into<String>, value: T) -> Result<()> {
        let value = serde_json::to_value(value).map_err(|error| {
            crate::Error::bad_request("invalid_setting_value", error.to_string())
        })?;
        crate::host_abi::host_call(HostCallRequest::SettingSet {
            key: key.into(),
            value,
        })?;
        Ok(())
    }

    /// Read a setting together with its optimistic-concurrency revision.
    /// Persisted settings start at revision `1`. A missing setting returns
    /// `None`; callers creating it conditionally should use expected revision `0`.
    pub fn get_versioned<T: DeserializeOwned>(
        &self,
        key: impl Into<String>,
    ) -> Result<Option<VersionedSetting<T>>> {
        let response =
            crate::host_abi::host_call(HostCallRequest::SettingGetVersioned { key: key.into() })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => decode_stored_setting(
                value,
                "Invalid versioned setting value",
                "Invalid setting value",
            )
            .map(Some),
        }
    }

    /// Read a versioned setting, substituting `T::default()` **only if missing**.
    /// A new setting has revision `0`, suitable for a subsequent conditional
    /// create. Malformed stored data and host errors are never treated as absent.
    pub fn get_versioned_or_default<T: DeserializeOwned + Default>(
        &self,
        key: impl Into<String>,
    ) -> Result<VersionedSetting<T>> {
        Ok(self
            .get_versioned(key)?
            .unwrap_or_else(|| VersionedSetting {
                value: T::default(),
                revision: 0,
            }))
    }

    /// Persist a setting only when its current revision matches
    /// `expected_revision`. Revision `0` means the setting must not exist yet.
    /// Successful writes return the stored value and its new revision.
    pub fn set_if_revision<T: Serialize + DeserializeOwned>(
        &self,
        key: impl Into<String>,
        value: T,
        expected_revision: i64,
    ) -> Result<VersionedSetting<T>> {
        validate_expected_setting_revision(expected_revision)?;

        let value = serde_json::to_value(value).map_err(|error| {
            crate::Error::bad_request("invalid_setting_value", error.to_string())
        })?;
        let response = crate::host_abi::host_call(HostCallRequest::SettingSetIfRevision {
            key: key.into(),
            value,
            expected_revision,
        })?;
        let value = response
            .value
            .ok_or_else(|| crate::Error::internal("Missing saved setting value"))?;
        decode_stored_setting(
            value,
            "Invalid saved setting value",
            "Invalid setting value",
        )
    }
}

#[derive(Clone)]
/// Client for invoking user settings host services.
pub struct UserSettingsClient {
    _context: PluginContext,
}

impl UserSettingsClient {
    /// Read a plugin preference for the current authenticated user.
    pub fn get<T: DeserializeOwned>(&self, key: impl Into<String>) -> Result<Option<T>> {
        let response =
            crate::host_abi::host_call(HostCallRequest::UserSettingGet { key: key.into() })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => serde_json::from_value(value).map(Some).map_err(|error| {
                crate::Error::internal(format!("Invalid user setting value: {error}"))
            }),
        }
    }

    /// Persist a plugin preference for the current authenticated user using
    /// last-write-wins semantics.
    pub fn set<T: Serialize>(&self, key: impl Into<String>, value: T) -> Result<()> {
        let value = serde_json::to_value(value).map_err(|error| {
            crate::Error::bad_request("invalid_user_setting_value", error.to_string())
        })?;
        crate::host_abi::host_call(HostCallRequest::UserSettingSet {
            key: key.into(),
            value,
        })?;
        Ok(())
    }

    /// Read a current-user preference together with its optimistic-concurrency
    /// revision. Persisted settings start at revision `1`; missing settings
    /// return `None`.
    pub fn get_versioned<T: DeserializeOwned>(
        &self,
        key: impl Into<String>,
    ) -> Result<Option<VersionedSetting<T>>> {
        let response = crate::host_abi::host_call(HostCallRequest::UserSettingGetVersioned {
            key: key.into(),
        })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => decode_stored_setting(
                value,
                "Invalid versioned user setting value",
                "Invalid user setting value",
            )
            .map(Some),
        }
    }

    /// Read a current-user preference with its revision, using `T::default()`
    /// only for an absent value. This preserves the host-derived user scope:
    /// callers cannot select or bypass the authenticated user identity.
    pub fn get_versioned_or_default<T: DeserializeOwned + Default>(
        &self,
        key: impl Into<String>,
    ) -> Result<VersionedSetting<T>> {
        Ok(self
            .get_versioned(key)?
            .unwrap_or_else(|| VersionedSetting {
                value: T::default(),
                revision: 0,
            }))
    }

    /// Persist a current-user preference only when its current revision matches
    /// `expected_revision`. Revision `0` means the preference must not exist.
    pub fn set_if_revision<T: Serialize + DeserializeOwned>(
        &self,
        key: impl Into<String>,
        value: T,
        expected_revision: i64,
    ) -> Result<VersionedSetting<T>> {
        validate_expected_setting_revision(expected_revision)?;

        let value = serde_json::to_value(value).map_err(|error| {
            crate::Error::bad_request("invalid_user_setting_value", error.to_string())
        })?;
        let response = crate::host_abi::host_call(HostCallRequest::UserSettingSetIfRevision {
            key: key.into(),
            value,
            expected_revision,
        })?;
        let value = response
            .value
            .ok_or_else(|| crate::Error::internal("Missing saved user setting value"))?;
        decode_stored_setting(
            value,
            "Invalid saved user setting value",
            "Invalid user setting value",
        )
    }
}

#[derive(Clone)]
/// Read-only client for plugin-owned, host-validated configuration variables.
pub struct ConfigurationVariablesClient {
    _context: PluginContext,
}

impl ConfigurationVariablesClient {
    /// Read a variable declared by this plugin. Missing optional values return
    /// None; missing required values and protection conflicts fail closed.
    pub fn get<T: DeserializeOwned>(&self, key: impl Into<String>) -> Result<Option<T>> {
        let response = crate::host_abi::host_call(HostCallRequest::ConfigurationVariableGet {
            key: key.into(),
        })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => serde_json::from_value(value)
                .map(Some)
                .map_err(|_| crate::Error::internal("Invalid configuration variable value")),
        }
    }
}

#[derive(Clone)]
/// Client for invoking secrets host services.
pub struct SecretsClient {
    _context: PluginContext,
}

impl SecretsClient {
    /// Performs the get operation through this API.
    pub fn get<T: DeserializeOwned>(&self, key: impl Into<String>) -> Result<Option<T>> {
        let response = crate::host_abi::host_call(HostCallRequest::SecretGet { key: key.into() })?;
        match response.value {
            None | Some(Value::Null) => Ok(None),
            Some(value) => serde_json::from_value(value)
                .map(Some)
                .map_err(|error| crate::Error::internal(format!("Invalid secret value: {error}"))),
        }
    }

    /// Performs the set operation through this API.
    pub fn set<T: Serialize>(&self, key: impl Into<String>, value: T) -> Result<()> {
        let value = serde_json::to_value(value).map_err(|error| {
            crate::Error::bad_request("invalid_secret_value", error.to_string())
        })?;
        crate::host_abi::host_call(HostCallRequest::SecretSet {
            key: key.into(),
            value,
        })?;
        Ok(())
    }

    /// Deletes a managed plugin secret.
    pub fn delete(&self, key: impl Into<String>) -> Result<()> {
        crate::host_abi::host_call(HostCallRequest::SecretDelete { key: key.into() })?;
        Ok(())
    }
}

#[derive(Clone)]
/// Client for invoking jobs host services.
pub struct JobsClient {
    _context: PluginContext,
}

impl JobsClient {
    /// Enqueues a background job with a serialized payload.
    pub fn enqueue<T: Serialize>(&self, job: impl Into<String>, payload: T) -> Result<()> {
        let payload = serde_json::to_value(payload)
            .map_err(|error| crate::Error::bad_request("invalid_job_payload", error.to_string()))?;
        crate::host_abi::host_call(HostCallRequest::JobEnqueue {
            job: job.into(),
            payload,
        })?;
        Ok(())
    }
}

#[derive(Clone)]
/// Public SDK type for logger.
pub struct Logger {
    _context: PluginContext,
}

impl Logger {
    /// Writes an informational structured log entry.
    pub fn info(&self, message: impl Into<String>) -> Result<()> {
        self.log("info", message, BTreeMap::new())
    }

    /// Writes a warning structured log entry.
    pub fn warn(&self, message: impl Into<String>) -> Result<()> {
        self.log("warn", message, BTreeMap::new())
    }

    /// Writes an error structured log entry.
    pub fn error(&self, message: impl Into<String>) -> Result<()> {
        self.log("error", message, BTreeMap::new())
    }

    /// Writes a structured log entry at the supplied level.
    pub fn log(
        &self,
        level: impl Into<String>,
        message: impl Into<String>,
        fields: BTreeMap<String, Value>,
    ) -> Result<()> {
        crate::host_abi::host_call(HostCallRequest::Log {
            level: level.into(),
            message: message.into(),
            fields,
        })?;
        Ok(())
    }
}

fn decode_value<T: DeserializeOwned>(value: Option<Value>) -> Result<T> {
    serde_json::from_value(value.unwrap_or(Value::Null))
        .map_err(|error| crate::Error::internal(format!("Invalid host result: {error}")))
}

#[cfg(test)]
#[path = "../tests/unit/context.rs"]
mod tests;

#[cfg(test)]
mod actor_validation_tests {
    use super::*;

    #[test]
    fn actor_pid_and_actor_kind_are_independent_guards() {
        let mut ctx = PluginContext::new(PluginInvocationContext {
            plugin_key: "p.example".into(),
            plugin_version: "1.0.0".into(),
            actor: PluginActor {
                pid: Some("service-42".into()),
                kind: Some("service".into()),
                ..Default::default()
            },
            scope: PluginExecutionScope::runtime(),
            invocation_id: "test".into(),
            correlation_id: "test".into(),
            depth: 0,
        });
        let missing = || Error::forbidden("no_actor", "Missing actor");
        let wrong = || Error::forbidden("not_guest", "Guest required");

        assert_eq!(ctx.require_actor_pid(missing()).unwrap(), "service-42");
        assert_eq!(
            ctx.require_actor_kind("guest", wrong()).unwrap_err().code(),
            "not_guest"
        );
        assert!(ctx.require_actor_kind("service", wrong()).is_ok());

        ctx.inner.actor.pid = Some("  ".into());
        assert_eq!(
            ctx.require_actor_pid(missing()).unwrap_err().code(),
            "no_actor"
        );
        ctx.inner.actor.pid = None;
        assert_eq!(
            ctx.require_actor_pid(missing()).unwrap_err().status_code(),
            Some(403)
        );
    }
}
