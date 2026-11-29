use serde::{Deserialize, Serialize};

/// Semantic target declared by an entity-reference field.
///
/// This is intentionally metadata only: the host does not create a physical
/// database foreign key across plugin-owned storage.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityRefTarget {
    /// Plugin key that owns or targets this value.
    pub plugin: String,
    /// Entity key addressed by this value.
    pub entity: String,
}

impl EntityRefTarget {
    /// Creates a new value.
    pub fn new(plugin: impl Into<String>, entity: impl Into<String>) -> Self {
        Self {
            plugin: plugin.into(),
            entity: entity.into(),
        }
    }

    /// Validates this value against the public protocol contract.
    pub fn validate(&self) -> Result<(), String> {
        validate_segment("plugin", &self.plugin)?;
        validate_segment("entity", &self.entity)
    }
}

/// Portable reference to an entity owned by a plugin.
///
/// References remain valid across storage implementations and deliberately do
/// not imply database-level cascading or installation-time foreign keys.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityRef {
    /// Plugin key that owns or targets this value.
    pub plugin: String,
    /// Entity key addressed by this value.
    pub entity: String,
    /// Persistent entity identifier.
    pub pid: String,
}

impl EntityRef {
    /// Creates a new value.
    pub fn new(
        plugin: impl Into<String>,
        entity: impl Into<String>,
        pid: impl Into<String>,
    ) -> Result<Self, String> {
        let value = Self {
            plugin: plugin.into(),
            entity: entity.into(),
            pid: pid.into(),
        };
        value.validate()?;
        Ok(value)
    }

    /// Returns the plugin/entity target portion of this entity reference.
    pub fn target(&self) -> EntityRefTarget {
        EntityRefTarget::new(self.plugin.clone(), self.entity.clone())
    }

    /// Validates this value against the public protocol contract.
    pub fn validate(&self) -> Result<(), String> {
        self.target().validate()?;
        let pid = self.pid.trim();
        if pid.is_empty() || pid.len() > 255 || pid.chars().any(char::is_whitespace) {
            return Err(
                "entity reference pid must be 1..=255 non-whitespace characters".to_string(),
            );
        }
        Ok(())
    }

    /// Validate target.
    pub fn validate_target(&self, target: &EntityRefTarget) -> Result<(), String> {
        self.validate()?;
        target.validate()?;
        if self.plugin != target.plugin || self.entity != target.entity {
            return Err(format!(
                "entity reference targets '{}:{}', expected '{}:{}'",
                self.plugin, self.entity, target.plugin, target.entity
            ));
        }
        Ok(())
    }
}

fn validate_segment(label: &str, value: &str) -> Result<(), String> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(format!(
            "entity reference {label} must be 1..=128 ASCII letters, digits, '.', '_' or '-'"
        ));
    }
    Ok(())
}

#[cfg(test)]
#[path = "../tests/unit/entity_ref.rs"]
mod tests;
