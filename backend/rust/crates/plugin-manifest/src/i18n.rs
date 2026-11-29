use semver::VersionReq;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Component, Path},
};

use crate::PluginKey;

pub const RESERVED_I18N_NAMESPACES: [&str; 3] = ["common", "terms", "runtime-shell"];

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginI18nDependency {
    pub namespace: String,
    pub version: String,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginI18nResource {
    pub locale: String,
    pub path: String,
    pub checksum: String,
}

/// Translation metadata owned by an executable plugin.
///
/// `namespace` must equal the plugin key. Developers use local keys in source;
/// the host supplies this namespace automatically.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginI18nManifest {
    pub namespace: String,
    pub default_locale: String,
    pub catalog: String,
    pub catalog_checksum: String,

    #[serde(default)]
    pub resources: Vec<PluginI18nResource>,

    #[serde(default)]
    pub requires: Vec<PluginI18nDependency>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum LocalizationResourceTarget {
    /// Translation for a plugin-owned catalog.
    Plugin {
        key: PluginKey,
        version: String,

        #[serde(default)]
        catalog_checksum: Option<String>,
    },

    /// Translation for a host-owned reserved catalog such as common/terms/runtime-shell.
    Shared { version: String },
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LocalizationPackResource {
    pub namespace: String,
    pub locale: String,
    pub path: String,

    #[serde(default)]
    pub target: Option<LocalizationResourceTarget>,
}

/// Non-executable plugin package which supplies translations for catalogs owned
/// by other plugins or by the runtime.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LocalizationPackManifest {
    #[serde(default)]
    pub resources: Vec<LocalizationPackResource>,
}

pub fn validate_plugin_i18n(
    plugin_key: &str,
    i18n: Option<&PluginI18nManifest>,
    errors: &mut Vec<String>,
) {
    let Some(i18n) = i18n else {
        return;
    };

    let namespace = i18n.namespace.trim();
    if namespace != plugin_key.trim() {
        errors.push(format!(
            "i18n.namespace '{}' must equal plugin key '{}'",
            i18n.namespace, plugin_key
        ));
    }

    if is_reserved_namespace(namespace) {
        errors.push(format!(
            "plugin '{}' cannot own reserved i18n namespace '{}'",
            plugin_key, namespace
        ));
    }

    validate_locale(&i18n.default_locale, "i18n.defaultLocale", errors);
    validate_package_path(&i18n.catalog, "i18n.catalog", errors);
    if i18n.catalog_checksum.trim().is_empty() {
        errors.push("i18n.catalogChecksum cannot be empty".to_string());
    }

    let mut locales = HashSet::new();
    let mut has_default = false;

    for resource in &i18n.resources {
        let locale = resource.locale.trim();
        validate_locale(locale, "i18n.resources[].locale", errors);
        validate_package_path(&resource.path, "i18n.resources[].path", errors);

        if resource.checksum.trim().is_empty() {
            errors.push("i18n.resources[].checksum cannot be empty".to_string());
        }

        if !locale.is_empty() && !locales.insert(locale.to_string()) {
            errors.push(format!(
                "i18n.resources contains duplicate locale '{}'",
                locale
            ));
        }

        if locale.eq_ignore_ascii_case(i18n.default_locale.trim()) {
            has_default = true;
        }
    }

    if !has_default {
        errors.push(format!(
            "i18n.resources must contain the default locale '{}'",
            i18n.default_locale
        ));
    }

    let mut required_namespaces = HashSet::new();
    for dependency in &i18n.requires {
        let namespace = dependency.namespace.trim();
        if namespace.is_empty() {
            errors.push("i18n.requires[].namespace cannot be empty".to_string());
            continue;
        }

        if namespace == plugin_key.trim() {
            errors.push(format!(
                "i18n.requires cannot reference the plugin's own namespace '{}'",
                namespace
            ));
        }

        if !required_namespaces.insert(namespace.to_string()) {
            errors.push(format!(
                "i18n.requires contains duplicate namespace '{}'",
                namespace
            ));
        }

        validate_version_requirement(
            &dependency.version,
            &format!("i18n.requires[{namespace}].version"),
            errors,
        );
    }
}

pub fn validate_localization_pack(
    pack: Option<&LocalizationPackManifest>,
    errors: &mut Vec<String>,
) {
    let Some(pack) = pack else {
        errors.push("localization_pack plugin requires localization block".to_string());
        return;
    };

    if pack.resources.is_empty() {
        errors.push("localization.resources must contain at least one resource".to_string());
        return;
    }

    let mut identities = HashSet::new();

    for resource in &pack.resources {
        let namespace = resource.namespace.trim();
        let locale = resource.locale.trim();

        if namespace.is_empty() {
            errors.push("localization.resources[].namespace cannot be empty".to_string());
        }

        validate_locale(locale, "localization.resources[].locale", errors);
        validate_package_path(&resource.path, "localization.resources[].path", errors);

        let identity = format!("{}:{}", namespace, locale.to_ascii_lowercase());
        if !identities.insert(identity.clone()) {
            errors.push(format!(
                "localization.resources contains duplicate target '{}'",
                identity
            ));
        }

        match &resource.target {
            Some(LocalizationResourceTarget::Plugin {
                key,
                version,
                catalog_checksum,
            }) => {
                if is_reserved_namespace(namespace) {
                    errors.push(format!(
                        "reserved namespace '{}' must use target.kind='shared'",
                        namespace
                    ));
                }

                if key.trim() != namespace {
                    errors.push(format!(
                        "localization resource namespace '{}' must match target plugin key '{}'",
                        namespace, key
                    ));
                }

                validate_version_requirement(
                    version,
                    "localization.resources[].target.version",
                    errors,
                );

                if matches!(catalog_checksum, Some(value) if value.trim().is_empty()) {
                    errors.push(
                        "localization.resources[].target.catalogChecksum cannot be empty when supplied"
                            .to_string(),
                    );
                }
            }

            Some(LocalizationResourceTarget::Shared { version }) => {
                if !is_reserved_namespace(namespace) {
                    errors.push(format!(
                        "target.kind='shared' may only target reserved namespaces; found '{}'",
                        namespace
                    ));
                }

                validate_version_requirement(
                    version,
                    "localization.resources[].target.version",
                    errors,
                );
            }

            None => {
                errors.push(format!(
                    "localization resource '{}:{}' requires an explicit target",
                    namespace, locale
                ));
            }
        }
    }
}

pub fn is_reserved_namespace(namespace: &str) -> bool {
    RESERVED_I18N_NAMESPACES
        .iter()
        .any(|reserved| *reserved == namespace.trim())
}

fn validate_version_requirement(value: &str, field: &str, errors: &mut Vec<String>) {
    if let Err(error) = VersionReq::parse(value.trim()) {
        errors.push(format!(
            "{field} has invalid semantic version requirement '{value}': {error}"
        ));
    }
}

fn validate_locale(value: &str, field: &str, errors: &mut Vec<String>) {
    let locale = value.trim();
    if locale.is_empty() {
        errors.push(format!("{field} cannot be empty"));
        return;
    }

    // BCP-47 validation is deliberately conservative here. The browser/runtime
    // performs canonicalisation; the manifest contract rejects path-like or
    // whitespace-containing values.
    if locale.contains(char::is_whitespace)
        || locale.contains('/')
        || locale.contains('\\')
        || locale.contains(':')
    {
        errors.push(format!("{field} contains invalid locale '{value}'"));
    }
}

fn validate_package_path(value: &str, field: &str, errors: &mut Vec<String>) {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        errors.push(format!("{field} cannot be empty"));
        return;
    }

    let path = Path::new(trimmed);
    if path.is_absolute() {
        errors.push(format!("{field} must be a package-relative path"));
        return;
    }

    for component in path.components() {
        match component {
            Component::Normal(_) | Component::CurDir => {}
            _ => {
                errors.push(format!("{field} must be a safe package-relative path"));
                return;
            }
        }
    }
}
