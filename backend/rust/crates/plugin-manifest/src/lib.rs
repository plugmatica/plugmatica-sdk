//! Canonical plugin package manifest model and validation contract.
//!
//! Manifest types are consumed by plugin tooling/packages in addition to the OSS
//! runtime, so lack of an internal call site is not sufficient evidence of dead code.

use plugmatica_protocol::{
    AccessPolicy, BackendContractDefinition, BackendContractRequirement,
    ConfigurationVariableDescriptor, ConnectionTypeDescriptor, ExtensionVisibility,
    FieldSensitivity, PLUGIN_DESCRIPTOR_VERSION, PLUGIN_HOST_CALL_ABI_VERSION,
    PLUGIN_INVOCATION_ABI_VERSION, PLUGIN_PROTOCOL_VERSION, PluginBackendDescriptor,
    PluginRoutePattern, SftpOperation, WorkflowNodeDescriptor, WorkflowNodeExecutor,
    WorkflowNodeKind, WorkflowTriggerSource, normalize_outbound_http_host_pattern,
    normalize_outbound_http_method, normalize_plugin_http_method, normalize_sftp_path,
    normalize_workflow_key,
};

use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

mod i18n;
pub use i18n::*;

/// Stable public identity used in manifests, dependencies and bootstrap data.
///
/// Example: `plugmatica.home`.
pub type PluginKey = String;

pub const PLUGIN_MANIFEST_VERSION: u32 = 1;
include!("manifest/capabilities.rs");
include!("manifest/shell.rs");
include!("manifest/extensions.rs");
include!("manifest/model.rs");
include!("manifest/validation.rs");
include!("manifest/backend_validation.rs");
include!("manifest/shell_validation.rs");
include!("manifest/metadata.rs");

#[cfg(test)]
#[path = "../tests/unit/lib.rs"]
mod tests;
fn collect_raw_extension_diagnostics(manifest: &Value) -> Vec<ManifestDiagnostic> {
    let Some(extensions) = manifest
        .get("frontend")
        .and_then(|value| value.as_object())
        .and_then(|frontend| frontend.get("extensions"))
        .and_then(|value| value.as_array())
    else {
        return Vec::new();
    };

    let mut diagnostics = Vec::new();

    for (index, extension) in extensions.iter().enumerate() {
        let Some(object) = extension.as_object() else {
            continue;
        };

        let prefix = format!("frontend.extensions[{index}]");

        let kind = object.get("kind").and_then(Value::as_str).map(str::trim);

        let extension_key = object
            .get("key")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty());

        let Some(kind) = kind else {
            continue;
        };

        let target = object.get("target");

        match kind {
            "ui" => {
                validate_raw_target_owner(target, &prefix, kind, extension_key, &mut diagnostics);

                validate_raw_target_string(
                    target,
                    &prefix,
                    "key",
                    kind,
                    extension_key,
                    None,
                    &mut diagnostics,
                );

                validate_raw_target_string(
                    target,
                    &prefix,
                    "point",
                    kind,
                    extension_key,
                    Some(
                        "UI contributions must identify the exact extension point on the target surface.",
                    ),
                    &mut diagnostics,
                );
            }

            "operation_hook" => {
                validate_raw_target_owner(target, &prefix, kind, extension_key, &mut diagnostics);

                validate_raw_target_string(
                    target,
                    &prefix,
                    "key",
                    kind,
                    extension_key,
                    None,
                    &mut diagnostics,
                );

                validate_raw_target_string(
                    target,
                    &prefix,
                    "operation",
                    kind,
                    extension_key,
                    Some(concat!(
                        "Operation hooks must identify the exact operation exposed by the target surface. ",
                        "Examples: action -> 'click', form -> 'submit', table -> 'load'/'refresh'/'export'."
                    )),
                    &mut diagnostics,
                );
            }

            "event_handler" => {
                validate_raw_target_owner(target, &prefix, kind, extension_key, &mut diagnostics);

                validate_raw_target_string(
                    target,
                    &prefix,
                    "event",
                    kind,
                    extension_key,
                    Some(
                        "Event handlers must identify the exact event exposed by the resolved target capability.",
                    ),
                    &mut diagnostics,
                );
            }

            "provider" => {
                validate_raw_target_owner(target, &prefix, kind, extension_key, &mut diagnostics);

                validate_raw_target_string(
                    target,
                    &prefix,
                    "provider",
                    kind,
                    extension_key,
                    Some(
                        "Provider contributions must identify the exact provider exposed by the resolved target capability.",
                    ),
                    &mut diagnostics,
                );
            }

            _ => {}
        }
    }

    diagnostics
}
fn validate_raw_target_owner(
    target: Option<&Value>,
    extension_path: &str,
    extension_kind: &str,
    extension_key: Option<&str>,
    diagnostics: &mut Vec<ManifestDiagnostic>,
) {
    let Some(target) = target.and_then(Value::as_object) else {
        diagnostics.push(ManifestDiagnostic { code: "manifest_missing_target".to_string(), path: format!("{extension_path}.target"), message: "required target object is missing".to_string(), hint: Some("Declare either target.plugin for a concrete provider or target.capability for provider-independent runtime resolution.".to_string()), extension_key: extension_key.map(ToOwned::to_owned), extension_kind: Some(extension_kind.to_string()) });
        return;
    };
    let plugin = target
        .get("plugin")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let capability = target.get("capability").and_then(Value::as_object);
    if plugin.is_none() && capability.is_none() {
        diagnostics.push(ManifestDiagnostic {
            code: "manifest_missing_target_owner".to_string(),
            path: format!("{extension_path}.target"),
            message: "target must declare either 'plugin' or 'capability'".to_string(),
            hint: Some(
                "Use target.capability for self-contained provider-independent extensions."
                    .to_string(),
            ),
            extension_key: extension_key.map(ToOwned::to_owned),
            extension_kind: Some(extension_kind.to_string()),
        });
    } else if plugin.is_some() && capability.is_some() {
        diagnostics.push(ManifestDiagnostic {
            code: "manifest_ambiguous_target_owner".to_string(),
            path: format!("{extension_path}.target"),
            message: "target cannot declare both 'plugin' and 'capability'".to_string(),
            hint: Some(
                "Choose concrete plugin targeting or capability resolution, not both.".to_string(),
            ),
            extension_key: extension_key.map(ToOwned::to_owned),
            extension_kind: Some(extension_kind.to_string()),
        });
    }
}

fn validate_raw_target_string(
    target: Option<&Value>,
    extension_path: &str,
    field: &str,
    extension_kind: &str,
    extension_key: Option<&str>,
    hint: Option<&str>,
    diagnostics: &mut Vec<ManifestDiagnostic>,
) {
    let path = format!("{extension_path}.target.{field}");

    let Some(target) = target.and_then(Value::as_object) else {
        diagnostics.push(ManifestDiagnostic {
            code: "manifest_missing_target".to_string(),

            path: format!("{extension_path}.target"),

            message: "required target object is missing".to_string(),

            hint: hint.map(ToOwned::to_owned),

            extension_key: extension_key.map(ToOwned::to_owned),

            extension_kind: Some(extension_kind.to_string()),
        });

        return;
    };

    match target.get(field) {
        None => {
            diagnostics.push(ManifestDiagnostic {
                code: "manifest_missing_field".to_string(),

                path,

                message: format!("required field '{field}' is missing"),

                hint: hint.map(ToOwned::to_owned),

                extension_key: extension_key.map(ToOwned::to_owned),

                extension_kind: Some(extension_kind.to_string()),
            });
        }

        Some(Value::String(value)) if value.trim().is_empty() => {
            diagnostics.push(ManifestDiagnostic {
                code: "manifest_empty_field".to_string(),

                path,

                message: format!("field '{field}' cannot be empty"),

                hint: hint.map(ToOwned::to_owned),

                extension_key: extension_key.map(ToOwned::to_owned),

                extension_kind: Some(extension_kind.to_string()),
            });
        }

        Some(Value::String(_)) => {}

        Some(_) => {
            diagnostics.push(ManifestDiagnostic {
                code: "manifest_invalid_field_type".to_string(),

                path,

                message: format!("field '{field}' must be a string"),

                hint: hint.map(ToOwned::to_owned),

                extension_key: extension_key.map(ToOwned::to_owned),

                extension_kind: Some(extension_kind.to_string()),
            });
        }
    }
}
fn build_deserialization_diagnostic(
    manifest: &Value,
    path: &str,
    cause: &str,
) -> ManifestDiagnostic {
    let extension = extension_from_path(manifest, path);

    ManifestDiagnostic {
        code: "manifest_deserialization_failed".to_string(),

        path: if path.trim().is_empty() {
            "$".to_string()
        } else {
            path.to_string()
        },

        message: cause.to_string(),

        hint: deserialization_hint(path, cause),

        extension_key: extension
            .and_then(|value| value.get("key").and_then(Value::as_str))
            .map(ToOwned::to_owned),

        extension_kind: extension
            .and_then(|value| value.get("kind").and_then(Value::as_str))
            .map(ToOwned::to_owned),
    }
}

fn extension_from_path<'a>(manifest: &'a Value, path: &str) -> Option<&'a Value> {
    let marker = "frontend.extensions[";

    let start = path.find(marker)? + marker.len();

    let remainder = &path[start..];

    let end = remainder.find(']')?;

    let index = remainder[..end].parse::<usize>().ok()?;

    manifest.get("frontend")?.get("extensions")?.get(index)
}

fn enrich_missing_field_path(path: &str, message: &str) -> String {
    let Some(field) = missing_field_name(message) else {
        return path.to_string();
    };

    if path.ends_with(field) {
        return path.to_string();
    }

    if path.trim().is_empty() {
        field.to_string()
    } else {
        format!("{path}.{field}")
    }
}

fn missing_field_name(message: &str) -> Option<&str> {
    const PREFIX: &str = "missing field `";

    let start = message.find(PREFIX)? + PREFIX.len();

    let remainder = &message[start..];

    let end = remainder.find('`')?;

    Some(&remainder[..end])
}

fn deserialization_hint(path: &str, message: &str) -> Option<String> {
    if path.ends_with(".target.operation") {
        return Some(
            concat!(
                "Operation hooks must target a specific operation exposed by the surface. ",
                "For standard UI-kit surfaces this is typically 'click' for an action, ",
                "'submit' for a form, or 'load'/'refresh'/'export' for a table."
            )
            .to_string(),
        );
    }

    if message.contains("unknown field") {
        return Some(
            concat!(
                "Plugin manifests use a strict schema. ",
                "Check the field name/casing against the current manifestVersion."
            )
            .to_string(),
        );
    }

    None
}
fn raw_manifest_string(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn infer_validation_path(message: &str) -> String {
    /*
     * Most of the existing validators already start their error
     * messages with paths such as:
     *
     * frontend.extensions[foo].module
     * shell.pages[foo].path
     *
     * Extract that first token for structured display.
     */
    message
        .split_whitespace()
        .next()
        .filter(|token| token.contains('.') || token.contains('['))
        .unwrap_or("$")
        .trim_end_matches(':')
        .to_string()
}

#[cfg(test)]
#[path = "../tests/unit/lib/protocol_metadata_freshness_tests.rs"]
mod protocol_metadata_freshness_tests;

#[cfg(test)]
#[path = "../tests/unit/lib/shell_app_target_tests.rs"]
mod shell_app_target_tests;
