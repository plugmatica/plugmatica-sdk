use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// Maximum bytes accepted for a source-less connection type identity.
pub const MAX_CONNECTION_TYPE_KEY_BYTES: usize = 128;

/// Optional source-less health-test contract for a managed connection type.
///
/// The command is owned by the declaring plugin. The runtime invokes it through
/// the normal plugin command boundary in a later execution step; credentials are
/// still resolved by the host connection service and are never serialized into
/// workflow or browser payloads.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ConnectionHealthTestDescriptor {
    /// Plugin command key used to perform a live connectivity check.
    pub command: String,
    /// Human-readable action label for generic management UI.
    #[serde(default)]
    pub label: String,
}

/// Optional source-less reconnect command for a managed connection type.
///
/// Interactive OAuth authorization is intentionally outside the V1 connection
/// descriptor. A future OAuth design must define a first-class browser callback,
/// CSRF/state and token-exchange contract rather than overloading plugin commands.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ConnectionReconnectDescriptor {
    /// Plugin command used to refresh/reconnect the managed connection.
    pub command: String,
    /// Human-readable action label for generic management UI.
    #[serde(default)]
    pub label: String,
}

/// Provider-owned immutable regional OAuth policy. Configuration persisted
/// for a Connection MUST match the installed descriptor exactly before the
/// runtime sends any OAuth credentials, redirect or provider-scoped request.
/// In particular, a malicious Connection edit cannot redirect the client
/// secret to an unrelated HTTPS token endpoint or request extra scopes.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OAuthRegionPolicyDescriptor {
    /// Trusted authorization endpoint.
    pub authorization_url: String,
    /// Trusted code and refresh-token endpoint.
    pub token_url: String,
    /// Exact trusted protected-resource HTTPS origin.
    pub resource_origin: String,
    /// Trusted HTTP Authorization scheme.
    pub authorization_scheme: String,
    /// Exact approved scope list.
    pub scopes: Vec<String>,
    /// Provider-declared separator for the authorization URL's scope value:
    /// standard OAuth space or a comma for providers that require it.
    /// This is signed plugin metadata, never editable Connection JSON.
    pub scope_separator: String,
    /// Provider-declared OAuth token POST parameter placement: `form` by
    /// default for standard OAuth or `query` for issuers requiring URL query
    /// parameters. Only immutable, validated plugin policy may select `query`;
    /// token queries can expose credentials to provider-side request logs.
    pub token_parameter_location: String,
    /// Exact provider-required authorization parameters.
    #[serde(default)]
    pub authorization_params: BTreeMap<String, String>,
}

/// Signed automatic OAuth regional-discovery contract. The callback's region and
/// issuer are *hints* until matched to an installed regional policy. The host
/// never uses a callback-supplied URL as an outbound request destination.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OAuthRegionDiscoveryDescriptor {
    /// Trusted region used to start the browser authorization flow.
    pub authorization_region: String,
    /// Exact callback parameter containing the authenticated account region.
    pub callback_region_parameter: String,
    /// Exact callback parameter containing the provider's issuer origin.
    pub callback_issuer_parameter: String,
}

/// Plugin-owned OAuth credential bundle references. Each entry names a
/// declared **secret JSON** Configuration Variable containing both the client
/// ID and client secret. The host resolves scope, platform and trusted ENV
/// defaults atomically; the plugin never reads process environment variables.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OAuthApplicationDescriptor {
    /// Exact credential variable to resolve for providers without a data center.
    /// May also be used for the provider's default region.
    pub credentials_variable: String,
    /// Exact per-region variable overrides; no cross-region credential fallback.
    #[serde(default)]
    pub region_variables: BTreeMap<String, String>,
    /// Installed provider-owned regional endpoints, scopes and auth scheme.
    /// This is trusted plugin metadata, not editable Connection configuration.
    pub region_policies: BTreeMap<String, OAuthRegionPolicyDescriptor>,
    /// Opt-in automatic region selection from verified OAuth callback metadata.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region_discovery: Option<OAuthRegionDiscoveryDescriptor>,
}

/// Non-secret managed Connection data visible to the owning plugin.
///
/// Secret values are deliberately excluded. The host resolves the opaque PID
/// inside the current execution scope and only returns enabled Connections
/// owned by the calling plugin.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ManagedConnection {
    /// Opaque stable Connection PID.
    pub pid: String,
    /// Stable plugin-local profile key.
    pub profile_key: String,
    /// Source-less connection type identity.
    pub resource_type: String,
    /// Host transport used by the Connection.
    pub transport: String,
    /// Non-secret plugin-owned configuration.
    pub config: Value,
}

/// Optional, non-secret, source-less presentation metadata for a Connection type.
/// Catalogue labels and icons are supplied by its installed owner plugin,
/// never inferred from the provider implementation, Connection config or secrets.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ConnectionCatalogueDescriptor {
    /// Stable lowercase grouping key, for example `email` or `file-transfer`.
    pub category: String,
    /// Human-readable provider name for search and browse surfaces.
    pub provider_name: String,
    /// Optional Lucide icon name; never a remote image or executable URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Optional provider documentation link. HTTPS only, no URL credentials.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub documentation_url: Option<String>,
}

/// Source-less managed connection type contributed by a plugin package.
///
/// `key` is the stable semantic compatibility identity. It is namespaced by
/// the declaring plugin (`<plugin-key>:<type-key>`) but is deliberately
/// independent of the host transport. A plugin may therefore declare multiple
/// HTTP- or SFTP-backed connection types without conflating domain identity
/// with the mechanism used to execute it. Configuration and secret schemas are
/// declarative UI/validation contracts only; secret values are never part of
/// this descriptor.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ConnectionTypeDescriptor {
    /// Stable lowercase connection type identity.
    pub key: String,
    /// Human-readable title shown in generic connection management.
    pub title: String,
    /// Longer description shown when creating or editing a connection.
    #[serde(default)]
    pub description: String,
    /// Optional presentation hints for Settings and public Connection selectors.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalogue: Option<ConnectionCatalogueDescriptor>,
    /// Host transport used by this connection (`http`, `sftp`, `smtp` or `oauth`).
    pub transport: String,
    /// Provider-neutral semantic capabilities implemented by this Connection type.
    ///
    /// Consumers should bind to capabilities when they need to accept multiple independently
    /// packaged provider types without enumerating those providers by plugin key.
    #[serde(default)]
    pub capabilities: Vec<String>,
    /// JSON Schema for non-secret connection configuration.
    #[serde(default)]
    pub config_schema: Value,
    /// JSON Schema for write-only secret fields.
    #[serde(default)]
    pub secret_schema: Value,
    /// Plugin-declared secret credential bundle identities. OAuth connections
    /// require this declaration; credentials are never stored in this descriptor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth_application: Option<OAuthApplicationDescriptor>,
    /// Optional live health-test contract.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health_test: Option<ConnectionHealthTestDescriptor>,
    /// Optional command-based reconnect metadata.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reconnect: Option<ConnectionReconnectDescriptor>,
}

impl ConnectionTypeDescriptor {
    /// Validate source-less structural invariants for this descriptor.
    pub fn validate(&self, owner_plugin: &str) -> Vec<String> {
        let mut errors = Vec::new();
        let owner = owner_plugin.trim().to_ascii_lowercase();
        let transport = self.transport.trim().to_ascii_lowercase();
        let key = self.key.trim().to_ascii_lowercase();
        if owner.is_empty() {
            errors.push("connection type owner plugin must not be empty".into());
        }
        if !matches!(transport.as_str(), "http" | "sftp" | "smtp" | "oauth") {
            errors.push(format!(
                "connection type '{}' transport must be http, sftp, smtp or oauth",
                self.key
            ));
        }
        let owner_prefix = format!("{owner}:");
        let semantic_key = key.strip_prefix(&owner_prefix).unwrap_or_default();
        if key.is_empty()
            || key != self.key
            || key.len() > MAX_CONNECTION_TYPE_KEY_BYTES
            || !key.chars().all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | ':')
            })
        {
            errors.push(format!(
                "connection type key '{}' must be lowercase, trimmed and portable",
                self.key
            ));
        } else if semantic_key.is_empty() || semantic_key.contains(':') {
            errors.push(format!(
                "connection type key '{}' must be namespaced as '<plugin-key>:<type-key>'",
                self.key
            ));
        }
        if self.title.trim().is_empty() {
            errors.push(format!(
                "connection type '{}' title must not be empty",
                self.key
            ));
        }
        if let Some(meta) = &self.catalogue {
            if meta.category.len() > 32
                || meta.category.is_empty()
                || !meta
                    .category
                    .bytes()
                    .next()
                    .is_some_and(|ch| ch.is_ascii_lowercase())
                || !meta
                    .category
                    .bytes()
                    .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
            {
                errors.push(format!(
                    "connection type '{}' catalogue category must be a lowercase slug",
                    self.key
                ));
            }
            if meta.provider_name.trim() != meta.provider_name
                || meta.provider_name.is_empty()
                || meta.provider_name.len() > 80
                || meta.provider_name.chars().any(char::is_control)
            {
                errors.push(format!(
                    "connection type '{}' catalogue providerName is invalid",
                    self.key
                ));
            }
            if let Some(icon) = &meta.icon {
                if icon.is_empty()
                    || icon.len() > 32
                    || !icon
                        .bytes()
                        .next()
                        .is_some_and(|ch| ch.is_ascii_uppercase())
                    || !icon.bytes().all(|ch| ch.is_ascii_alphanumeric())
                {
                    errors.push(format!(
                        "connection type '{}' catalogue icon must be a safe icon identifier",
                        self.key
                    ));
                }
            }
            if let Some(url) = &meta.documentation_url {
                // Strict link policy: external HTTPS DNS name, no userinfo or
                // control characters. This link is metadata, never fetched by the host.
                let rest = url.strip_prefix("https://").unwrap_or("");
                let authority = rest.split(&['/', '?', '#'][..]).next().unwrap_or("");
                if url.len() > 512
                    || authority.is_empty()
                    || !authority.contains('.')
                    || authority.starts_with('.')
                    || authority.ends_with('.')
                    || !authority
                        .bytes()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == b'.' || ch == b'-')
                    || url.bytes().any(|ch| {
                        ch.is_ascii_whitespace()
                            || ch.is_ascii_control()
                            || ch == b'\\'
                            || ch == b'@'
                    })
                {
                    errors.push(format!(
                        "connection type '{}' catalogue documentationUrl must be a safe HTTPS link",
                        self.key
                    ));
                }
            }
        }
        let mut seen_capabilities = BTreeSet::new();
        for capability in &self.capabilities {
            let normalized = capability.trim().to_ascii_lowercase();
            if normalized.is_empty()
                || normalized != *capability
                || normalized.len() > MAX_CONNECTION_TYPE_KEY_BYTES
                || !normalized.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | ':')
                })
            {
                errors.push(format!(
                    "connection type '{}' capability '{}' must be lowercase, trimmed and portable",
                    self.key, capability
                ));
                continue;
            }
            if !seen_capabilities.insert(normalized) {
                errors.push(format!(
                    "connection type '{}' capability '{}' is duplicated",
                    self.key, capability
                ));
            }
        }
        for (name, schema) in [
            ("configSchema", &self.config_schema),
            ("secretSchema", &self.secret_schema),
        ] {
            if !schema.is_null() && !schema.is_object() {
                errors.push(format!(
                    "connection type '{}' {name} must be a JSON Schema object",
                    self.key
                ));
            }
        }
        if self.oauth_application.is_some() && transport != "oauth" {
            errors.push(format!(
                "connection type '{}' oauthApplication is valid only for oauth transport",
                self.key,
            ));
        }
        if let Some(oauth) = &self.oauth_application {
            if oauth.region_policies.is_empty() {
                errors.push(format!(
                    "OAuth Connection '{}' has no trusted regional policies",
                    self.key
                ));
            }
            for region in oauth.region_variables.keys() {
                if !oauth.region_policies.contains_key(region) {
                    errors.push(format!(
                        "OAuth Connection '{}' has no trusted policy for credential region '{}'",
                        self.key, region
                    ));
                }
            }
            if let Some(discovery) = &oauth.region_discovery {
                let valid_parameter = |name: &str| {
                    name.len() <= 64
                        && !name.is_empty()
                        && name.bytes().all(|byte| {
                            byte.is_ascii_lowercase()
                                || byte.is_ascii_digit()
                                || byte == b'-'
                                || byte == b'_'
                        })
                };
                if !oauth
                    .region_policies
                    .contains_key(&discovery.authorization_region)
                    || !valid_parameter(&discovery.callback_region_parameter)
                    || !valid_parameter(&discovery.callback_issuer_parameter)
                    || discovery.callback_region_parameter == discovery.callback_issuer_parameter
                {
                    errors.push(format!(
                        "OAuth Connection '{}' has invalid signed callback region discovery",
                        self.key
                    ));
                }
            }
            for (region, policy) in &oauth.region_policies {
                if region.is_empty()
                    || region.len() > 24
                    || !region
                        .bytes()
                        .all(|byte| byte.is_ascii_lowercase() || byte == b'-')
                    || !policy.authorization_url.starts_with("https://")
                    || !policy.token_url.starts_with("https://")
                    || !policy.resource_origin.starts_with("https://")
                    || policy.authorization_scheme.is_empty()
                    || policy.scopes.is_empty()
                    || policy.authorization_url.len() > 2048
                    || policy.token_url.len() > 2048
                    || policy.resource_origin.len() > 2048
                    || policy.scopes.len() > 24
                    || policy.authorization_params.len() > 8
                    || !matches!(policy.scope_separator.as_str(), " " | ",")
                    || !matches!(policy.token_parameter_location.as_str(), "form" | "query")
                {
                    errors.push(format!(
                        "OAuth Connection '{}' has invalid trusted policy for region '{}'",
                        self.key, region
                    ));
                }
            }
        }
        if let Some(test) = &self.health_test {
            if test.command.trim().is_empty() || test.command.trim() != test.command {
                errors.push(format!(
                    "connection type '{}' healthTest.command must be trimmed and non-empty",
                    self.key
                ));
            }
        }
        if let Some(reconnect) = &self.reconnect {
            if reconnect.command.trim().is_empty() || reconnect.command.trim() != reconnect.command
            {
                errors.push(format!(
                    "connection type '{}' reconnect.command must be trimmed and non-empty",
                    self.key
                ));
            }
        }
        errors
    }
}

/// Validate a set of connection type descriptors owned by one plugin.
pub fn validate_connection_types(
    owner_plugin: &str,
    descriptors: &[ConnectionTypeDescriptor],
) -> Vec<String> {
    let mut errors = Vec::new();
    let mut seen = BTreeSet::new();
    for descriptor in descriptors {
        errors.extend(descriptor.validate(owner_plugin));
        if !seen.insert(descriptor.key.as_str()) {
            errors.push(format!(
                "connection type '{}' is duplicated",
                descriptor.key
            ));
        }
    }
    errors
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn descriptor() -> ConnectionTypeDescriptor {
        ConnectionTypeDescriptor {
            key: "plugmatica.test:primary".into(),
            title: "Test HTTP".into(),
            description: String::new(),
            catalogue: None,
            transport: "http".into(),
            capabilities: vec![],
            config_schema: json!({ "type": "object" }),
            secret_schema: json!({ "type": "object" }),
            oauth_application: None,
            health_test: None,
            reconnect: Some(ConnectionReconnectDescriptor {
                command: "connection.reconnect".into(),
                label: "Reconnect".into(),
            }),
        }
    }

    #[test]
    fn catalogue_metadata_is_source_less_and_rejects_unsafe_values() {
        let mut item = descriptor();
        let catalogue = ConnectionCatalogueDescriptor {
            category: "email".into(),
            provider_name: "Example Mail".into(),
            icon: Some("Mail".into()),
            documentation_url: Some("https://docs.example.com/setup".into()),
        };
        item.catalogue = Some(catalogue.clone());
        assert!(item.validate("plugmatica.test").is_empty());
        let json = serde_json::to_value(&item).unwrap();
        assert_eq!(json["catalogue"]["providerName"], "Example Mail");
        assert_eq!(
            serde_json::from_value::<ConnectionTypeDescriptor>(json).unwrap(),
            item
        );

        for invalid in ["mail/team", "Mail", "", "a----x_"] {
            item.catalogue.as_mut().unwrap().category = invalid.into();
            assert!(item
                .validate("plugmatica.test")
                .iter()
                .any(|e| e.contains("catalogue category")));
        }
        item.catalogue.as_mut().unwrap().category = "email".into();
        item.catalogue.as_mut().unwrap().documentation_url = Some("javascript:alert(1)".into());
        assert!(item
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("documentationUrl")));
        item.catalogue.as_mut().unwrap().documentation_url =
            Some("https://me:pass@evil.example.com".into());
        assert!(item
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("documentationUrl")));
        item.catalogue.as_mut().unwrap().documentation_url =
            Some("https://docs.example.com/help".into());
        item.catalogue.as_mut().unwrap().icon = Some("../../evil".into());
        assert!(item
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("catalogue icon")));
        item.catalogue.as_mut().unwrap().icon = Some("Mail".into());
        item.catalogue.as_mut().unwrap().provider_name = "\u{0}bad".into();
        assert!(item
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("providerName")));
        assert_eq!(catalogue.provider_name, "Example Mail");
    }

    #[test]
    fn oauth_secret_client_id_policy_is_restricted_to_oauth_transport() {
        let mut example = descriptor();
        example.oauth_application = Some(OAuthApplicationDescriptor {
            credentials_variable: "plugmatica.test:oauth.credentials".into(),
            region_variables: BTreeMap::new(),
            region_discovery: None,
            region_policies: BTreeMap::from([(
                "default".into(),
                OAuthRegionPolicyDescriptor {
                    authorization_url: "https://auth.example.com/authorize".into(),
                    token_url: "https://auth.example.com/token".into(),
                    resource_origin: "https://api.example.com".into(),
                    authorization_scheme: "Bearer".into(),
                    scopes: vec!["mail.read".into()],
                    scope_separator: " ".into(),
                    token_parameter_location: "form".into(),
                    authorization_params: BTreeMap::new(),
                },
            )]),
        });
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|error| error.contains("oauthApplication is valid only for oauth transport")));
        example.transport = "oauth".into();
        assert!(example.validate("plugmatica.test").is_empty());
        example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_policies
            .get_mut("default")
            .unwrap()
            .scope_separator = ";".into();
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|error| error.contains("invalid trusted policy")));
        example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_policies
            .get_mut("default")
            .unwrap()
            .scope_separator = " ".into();
        example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_policies
            .get_mut("default")
            .unwrap()
            .token_parameter_location = "header".into();
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|error| error.contains("invalid trusted policy")));
        example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_policies
            .get_mut("default")
            .unwrap()
            .token_parameter_location = "query".into();
        assert!(example.validate("plugmatica.test").is_empty());
        let encoded = serde_json::to_value(&example).unwrap();
        assert_eq!(
            encoded["oauthApplication"]["credentialsVariable"],
            "plugmatica.test:oauth.credentials"
        );
        assert_eq!(
            serde_json::from_value::<ConnectionTypeDescriptor>(encoded).unwrap(),
            example
        );
    }

    #[test]
    fn signed_region_discovery_requires_a_known_start_region_and_distinct_safe_fields() {
        let mut example = descriptor();
        example.transport = "oauth".into();
        example.oauth_application = Some(OAuthApplicationDescriptor {
            credentials_variable: "plugmatica.test:oauth.credentials".into(),
            region_variables: BTreeMap::new(),
            region_policies: BTreeMap::from([(
                "us".into(),
                OAuthRegionPolicyDescriptor {
                    authorization_url: "https://accounts.example.com/oauth/authorize".into(),
                    token_url: "https://accounts.example.com/oauth/token".into(),
                    resource_origin: "https://mail.example.com".into(),
                    authorization_scheme: "Bearer".into(),
                    scopes: vec!["mail.read".into()],
                    scope_separator: " ".into(),
                    token_parameter_location: "form".into(),
                    authorization_params: BTreeMap::new(),
                },
            )]),
            region_discovery: Some(OAuthRegionDiscoveryDescriptor {
                authorization_region: "us".into(),
                callback_region_parameter: "location".into(),
                callback_issuer_parameter: "accounts-server".into(),
            }),
        });
        assert!(example.validate("plugmatica.test").is_empty());
        let encoded = serde_json::to_value(&example).unwrap();
        assert_eq!(
            encoded["oauthApplication"]["regionDiscovery"]["callbackIssuerParameter"],
            "accounts-server"
        );
        assert_eq!(
            serde_json::from_value::<ConnectionTypeDescriptor>(encoded).unwrap(),
            example
        );

        let discovery = example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_discovery
            .as_mut()
            .unwrap();
        discovery.authorization_region = "unknown".into();
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("invalid signed callback region discovery")));
        let discovery = example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_discovery
            .as_mut()
            .unwrap();
        discovery.authorization_region = "us".into();
        discovery.callback_issuer_parameter = "location".into();
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("invalid signed callback region discovery")));
        example
            .oauth_application
            .as_mut()
            .unwrap()
            .region_discovery
            .as_mut()
            .unwrap()
            .callback_issuer_parameter = "Accounts Server".into();
        assert!(example
            .validate("plugmatica.test")
            .iter()
            .any(|e| e.contains("invalid signed callback region discovery")));
    }

    #[test]
    fn command_reconnect_descriptor_is_valid() {
        assert!(descriptor().validate("plugmatica.test").is_empty());
    }

    #[test]
    fn reconnect_command_must_be_trimmed_and_non_empty() {
        let mut value = descriptor();
        value.reconnect.as_mut().unwrap().command = " ".into();
        assert!(value
            .validate("plugmatica.test")
            .iter()
            .any(|error| error.contains("reconnect.command")));
    }

    #[test]
    fn semantic_type_identity_is_independent_of_transport() {
        let mut value = descriptor();
        value.key = "plugmatica.test:secondary".into();
        value.transport = "http".into();
        assert!(value.validate("plugmatica.test").is_empty());
    }

    #[test]
    fn semantic_type_identity_must_be_owned_by_declaring_plugin() {
        let mut value = descriptor();
        value.key = "plugmatica.other:primary".into();
        assert!(value
            .validate("plugmatica.test")
            .iter()
            .any(|error| error.contains("namespaced")));
    }

    #[test]
    fn legacy_oauth_mode_shape_is_not_accepted() {
        let value = json!({
            "key": "plugmatica.test:primary",
            "title": "Test HTTP",
            "transport": "http",
            "configSchema": { "type": "object" },
            "secretSchema": { "type": "object" },
            "reconnect": {
                "mode": "oauth2"
            }
        });
        assert!(serde_json::from_value::<ConnectionTypeDescriptor>(value).is_err());
    }
}
