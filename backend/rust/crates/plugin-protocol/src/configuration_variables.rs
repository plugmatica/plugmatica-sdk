//! Source-less, plugin-owned configuration variable definitions.
//!
//! The host, never a management request, determines the type and whether a
//! plugin-owned variable must remain encrypted. Values are not part of this
//! descriptor and must never be published into a package manifest.
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Value shape accepted when configuring a host-managed variable.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ConfigurationValueType {
    /// UTF-8 text.
    String,
    /// Valid absolute HTTP(S) URL.
    Url,
    /// Finite JSON number.
    Number,
    /// Boolean flag.
    Boolean,
    /// JSON object or array.
    Json,
}

/// Storage and disclosure policy imposed by the declaring plugin.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ConfigurationProtection {
    /// Non-secret: readable by authorized management users.
    Ordinary,
    /// Secret: encrypted at rest, never readable through management APIs.
    Secret,
}

/// Where the host may look for a value when resolving a declared slot.
///
/// `CurrentScope` is the secure default. `ScopeOrPlatform` opts in to the
/// operator-controlled runtime defaults for the SAME declared plugin key;
/// a configured value in the execution scope always takes precedence.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ConfigurationScopePolicy {
    /// Resolve a value only from the active execution scope (the safe default).
    #[default]
    CurrentScope,
    /// Prefer the active scope and allow an operator-owned platform default
    /// for the same declared plugin key when no scoped value is configured.
    ScopeOrPlatform,
}

/// A plugin-declared configuration slot. This is *not* a variable value.
///
/// Identity must be `<plugin-key>:<local-key>` and is reserved for the
/// declaring plugin. The host validates this exact descriptor from its
/// signed/installed backend package independently of any browser request.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ConfigurationVariableDescriptor {
    /// Stable, namespaced semantic key.
    pub key: String,
    /// Non-empty human-readable field label.
    pub title: String,
    /// Optional help text.
    #[serde(default)]
    pub description: String,
    /// Expected value shape.
    pub value_type: ConfigurationValueType,
    /// Whether all values must be encrypted.
    pub protection: ConfigurationProtection,
    /// Whether the slot must be configured before its consumer can use it.
    #[serde(default)]
    pub required: bool,
    /// Explicitly authorize fallback to operator-provisioned platform defaults.
    #[serde(default)]
    pub scope_policy: ConfigurationScopePolicy,
}

impl ConfigurationVariableDescriptor {
    /// Reject invalid or foreign declarations before package installation.
    pub fn validate(&self, owner_plugin: &str) -> Vec<String> {
        let mut errors = Vec::new();
        let prefix = format!("{owner_plugin}:");
        let local = self.key.strip_prefix(&prefix).unwrap_or_default();
        if owner_plugin.is_empty()
            || owner_plugin == "custom"
            || self.key.len() > 200
            || local.is_empty()
            || local.contains(':')
            || local.starts_with('.')
            || local.ends_with('.')
            || !self.key.bytes().all(|byte| {
                byte.is_ascii_lowercase()
                    || byte.is_ascii_digit()
                    || matches!(byte, b'.' | b'-' | b'_' | b':')
            })
        {
            errors.push(format!("configuration variable '{}' must be owned by '{}' with a canonical lowercase identity", self.key, owner_plugin));
        }
        if self.title.trim().is_empty() || self.title.len() > 160 {
            errors.push(format!(
                "configuration variable '{}' must have a title (max 160 bytes)",
                self.key
            ));
        }
        if self.description.len() > 1024 {
            errors.push(format!(
                "configuration variable '{}' description is too long",
                self.key
            ));
        }
        errors
    }
}

/// Validate a plugin's complete variable-definition catalogue.
pub fn validate_configuration_variables(
    owner_plugin: &str,
    definitions: &[ConfigurationVariableDescriptor],
) -> Vec<String> {
    let mut errors = Vec::new();
    let mut identities = BTreeSet::new();
    for definition in definitions {
        errors.extend(definition.validate(owner_plugin));
        if !identities.insert(definition.key.as_str()) {
            errors.push(format!(
                "duplicate configuration variable '{}'",
                definition.key
            ));
        }
    }
    errors
}

#[cfg(test)]
mod tests {
    use super::*;
    fn secret() -> ConfigurationVariableDescriptor {
        ConfigurationVariableDescriptor {
            key: "plugmatica.email-zoho:oauth.client-id".into(),
            title: "OAuth Client ID".into(),
            description: String::new(),
            value_type: ConfigurationValueType::String,
            protection: ConfigurationProtection::Secret,
            required: true,
            scope_policy: ConfigurationScopePolicy::CurrentScope,
        }
    }
    #[test]
    fn owner_and_protection_are_not_controlled_by_the_caller() {
        let definition = secret();
        assert!(definition.validate("plugmatica.email-zoho").is_empty());
        assert!(!definition.validate("plugmatica.email-smtp").is_empty());
        let json = serde_json::to_value(&definition).unwrap();
        assert_eq!(json["protection"], "secret");
        assert_eq!(json["valueType"], "string");
    }
    #[test]
    fn invalid_or_duplicate_definitions_fail_validation() {
        let mut invalid = secret();
        invalid.key = "plugmatica.email-zoho:oauth:clientId".into();
        assert!(!invalid.validate("plugmatica.email-zoho").is_empty());
        let definition = secret();
        assert_eq!(
            validate_configuration_variables(
                "plugmatica.email-zoho",
                &[definition.clone(), definition]
            )
            .len(),
            1
        );
    }
    #[test]
    fn scope_fallback_is_opt_in_and_manifest_visible() {
        let restricted = secret();
        assert_eq!(
            restricted.scope_policy,
            ConfigurationScopePolicy::CurrentScope
        );
        let mut shared = restricted.clone();
        shared.scope_policy = ConfigurationScopePolicy::ScopeOrPlatform;
        let encoded = serde_json::to_value(&shared).unwrap();
        assert_eq!(encoded["scopePolicy"], "scope_or_platform");
        assert_eq!(
            serde_json::from_value::<ConfigurationVariableDescriptor>(encoded).unwrap(),
            shared
        );
        // Omitted scopePolicy remains the most restrictive choice.
        let mut old_json = serde_json::to_value(restricted.clone()).unwrap();
        old_json.as_object_mut().unwrap().remove("scopePolicy");
        assert_eq!(
            serde_json::from_value::<ConfigurationVariableDescriptor>(old_json).unwrap(),
            restricted
        );
    }
}
