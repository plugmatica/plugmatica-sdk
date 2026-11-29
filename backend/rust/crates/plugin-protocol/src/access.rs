use serde::{Deserialize, Serialize};

#[derive(
    Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash,
)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported extension visibility values.
pub enum ExtensionVisibility {
    #[default]
    /// Accessible without an additional capability.
    Public,
    /// Accessible only when the caller holds the required capability.
    Protected,
    /// Accessible only to the owning plugin/runtime boundary.
    Internal,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of access policy.
pub struct AccessPolicy {
    /// Visibility policy applied to this contract.
    pub visibility: ExtensionVisibility,

    /// Required source-plugin capability when visibility is `protected`.
    pub capability: Option<String>,

    /// Optional actor scope which must be present on the invocation actor.
    pub required_scope: Option<String>,
}

impl AccessPolicy {
    /// Creates a policy that is visible to any permitted caller.
    pub const fn public() -> Self {
        Self {
            visibility: ExtensionVisibility::Public,
            capability: None,
            required_scope: None,
        }
    }

    /// Creates a protected policy that requires the supplied source-plugin capability.
    pub fn protected(capability: impl Into<String>) -> Self {
        Self {
            visibility: ExtensionVisibility::Protected,
            capability: Some(capability.into()),
            required_scope: None,
        }
    }

    /// Creates a policy restricted to the owning plugin/runtime boundary.
    pub const fn internal() -> Self {
        Self {
            visibility: ExtensionVisibility::Internal,
            capability: None,
            required_scope: None,
        }
    }

    /// Adds an actor-scope requirement to this policy.
    pub fn requiring_scope(mut self, scope: impl Into<String>) -> Self {
        self.required_scope = Some(scope.into());
        self
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported field sensitivity values.
pub enum FieldSensitivity {
    #[default]
    /// Ordinary field data with no additional sensitivity handling.
    Normal,
    /// Sensitive field data that requires protected handling.
    Sensitive,
    /// Secret field data that must not be exposed as ordinary entity data.
    Secret,
}
