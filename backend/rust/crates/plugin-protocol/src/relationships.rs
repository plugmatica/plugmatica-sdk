//! Owner-published, host-authorized typed entity relationships. Consumers may
//! attach relationships only after an entity owner explicitly opts in.
use crate::AccessPolicy;
use serde::{Deserialize, Serialize};

/// Reserved event source for relationship subjects' lifecycle cleanup subscriptions.
pub const RELATIONSHIP_DELETE_SOURCE: &str = "*";
/// Only deleted opted-in entity lifecycle occurrences match this selector.
pub const RELATIONSHIP_DELETE_EVENT: &str = "entity.*.deleted";

/// Current entity relationship authorization contract version.
pub const ENTITY_RELATIONSHIP_VERSION: u32 = 1;

/// The entity owner's independent grants to attach and inspect relationships.
/// These are not visibility shortcuts: the host also checks get authorization,
/// actor, scope, current existence and the calling plugin's exact object grant.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntityRelationshipPolicy {
    /// Grant to create/remove a typed association with an owned entity.
    pub attach: AccessPolicy,
    /// Grant to view an existing association to an owned entity.
    pub read: AccessPolicy,
}

/// Host object read request for one typed relationship subject.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntityRelationshipRequest {
    /// Exactly ENTITY_RELATIONSHIP_VERSION.
    pub version: u32,
    /// Owner of the referenced entity.
    pub plugin: String,
    /// Owned entity contract key.
    pub entity: String,
    /// UUID identity of the referenced entity.
    pub pid: String,
    /// One of `attach` or `read`.
    pub operation: String,
}

impl EntityRelationshipRequest {
    /// Reject unsupported versions and unbounded/malformed references.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ENTITY_RELATIONSHIP_VERSION {
            return Err("unsupported entity relationship contract version".into());
        }
        for (name, value) in [("plugin", &self.plugin), ("entity", &self.entity)] {
            if value.is_empty()
                || value.len() > 128
                || !value
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
            {
                return Err(format!("invalid relationship {name}"));
            }
        }
        if self.pid.len() != 36 || !self.pid.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
            return Err("invalid relationship pid".into());
        }
        if !matches!(self.operation.as_str(), "attach" | "read") {
            return Err("relationship operation must be attach or read".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relationship_contract_rejects_unknown_operation_and_version() {
        let mut input = EntityRelationshipRequest {
            version: 1,
            plugin: "example.owner".into(),
            entity: "record".into(),
            pid: "00000000-0000-4000-8000-000000000001".into(),
            operation: "attach".into(),
        };
        assert!(input.validate().is_ok());
        input.operation = "delete".into();
        assert!(input.validate().is_err());
        input.operation = "read".into();
        input.version = 2;
        assert!(input.validate().is_err());
    }
}
