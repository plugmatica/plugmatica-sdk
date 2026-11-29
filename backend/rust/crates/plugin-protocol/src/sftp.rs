use crate::{BlobMetadata, BlobRef, WorkflowManagedResourceKind, WorkflowManagedResourceRef};
use serde::{Deserialize, Serialize};

/// Maximum supported SFTP profile key bytes.
pub const MAX_SFTP_PROFILE_KEY_BYTES: usize = 128;
/// Maximum supported SFTP path bytes.
pub const MAX_SFTP_PATH_BYTES: usize = 4096;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported SFTP operation values.
pub enum SftpOperation {
    /// Selects the list form of `SftpOperation`.
    List,
    /// Selects the stat form of `SftpOperation`.
    Stat,
    /// Selects the download form of `SftpOperation`.
    Download,
    /// Selects the upload form of `SftpOperation`.
    Upload,
    /// Selects the move form of `SftpOperation`.
    Move,
    /// Selects the delete form of `SftpOperation`.
    Delete,
    /// Selects the create directory form of `SftpOperation`.
    CreateDirectory,
}

impl SftpOperation {
    /// Returns str for this value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::List => "list",
            Self::Stat => "stat",
            Self::Download => "download",
            Self::Upload => "upload",
            Self::Move => "move",
            Self::Delete => "delete",
            Self::CreateDirectory => "create_directory",
        }
    }
}

/// Normalizes and validates connection profile key.
pub fn normalize_connection_profile_key(value: &str) -> Result<String, String> {
    let value = value.trim().to_ascii_lowercase();
    if value.is_empty() || value.len() > MAX_SFTP_PROFILE_KEY_BYTES {
        return Err(format!(
            "connection profile key must contain 1 to {MAX_SFTP_PROFILE_KEY_BYTES} bytes"
        ));
    }
    if !value
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
        || !value
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
    {
        return Err(
            "connection profile key must start with an ASCII letter or digit and contain only letters, digits, dots, hyphens or underscores"
                .to_string(),
        );
    }
    Ok(value)
}

/// Validates and normalizes an absolute remote POSIX path. Parent traversal,
/// repeated separators, control characters and platform-specific separators
/// are rejected so capability prefixes have deterministic meaning.
pub fn normalize_sftp_path(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.len() > MAX_SFTP_PATH_BYTES {
        return Err(format!(
            "SFTP path must contain 1 to {MAX_SFTP_PATH_BYTES} bytes"
        ));
    }
    if !value.starts_with('/') {
        return Err("SFTP path must be absolute".to_string());
    }
    if value.contains('\0')
        || value.contains('\\')
        || value.chars().any(char::is_control)
        || value.contains("//")
    {
        return Err("SFTP path contains an unsupported character or separator".to_string());
    }
    if value
        .split('/')
        .any(|segment| matches!(segment, "." | ".."))
    {
        return Err("SFTP path cannot contain '.' or '..' segments".to_string());
    }
    if value == "/" {
        Ok(value.to_string())
    } else {
        Ok(value.trim_end_matches('/').to_string())
    }
}

/// Returns whether a normalized SFTP path is equal to or contained by a prefix.
pub fn sftp_path_matches(prefix: &str, path: &str) -> bool {
    let (Ok(prefix), Ok(path)) = (normalize_sftp_path(prefix), normalize_sftp_path(path)) else {
        return false;
    };
    prefix == "/"
        || path == prefix
        || path
            .strip_prefix(&prefix)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
/// Supported outbound SFTP operation values.
pub enum OutboundSftpOperation {
    /// Selects the list form of `OutboundSftpOperation`.
    List {
        /// Normalized path associated with this value.
        path: String,
    },
    /// Selects the stat form of `OutboundSftpOperation`.
    Stat {
        /// Normalized path associated with this value.
        path: String,
    },
    /// Selects the download form of `OutboundSftpOperation`.
    Download {
        /// Normalized path associated with this value.
        path: String,
        #[serde(default)]
        /// Optional file name associated with the blob.
        file_name: Option<String>,
    },
    /// Selects the upload form of `OutboundSftpOperation`.
    Upload {
        /// Normalized path associated with this value.
        path: String,
        /// Blob reference addressed by this operation.
        blob: BlobRef,
    },
    /// Selects the move form of `OutboundSftpOperation`.
    Move {
        /// From associated with this `OutboundSftpOperation`.
        from: String,
        /// To associated with this `OutboundSftpOperation`.
        to: String,
    },
    /// Selects the delete form of `OutboundSftpOperation`.
    Delete {
        /// Normalized path associated with this value.
        path: String,
    },
    /// Selects the create directory form of `OutboundSftpOperation`.
    CreateDirectory {
        /// Normalized path associated with this value.
        path: String,
    },
}

impl OutboundSftpOperation {
    /// Returns the capability-level SFTP operation required by this request.
    pub const fn kind(&self) -> SftpOperation {
        match self {
            Self::List { .. } => SftpOperation::List,
            Self::Stat { .. } => SftpOperation::Stat,
            Self::Download { .. } => SftpOperation::Download,
            Self::Upload { .. } => SftpOperation::Upload,
            Self::Move { .. } => SftpOperation::Move,
            Self::Delete { .. } => SftpOperation::Delete,
            Self::CreateDirectory { .. } => SftpOperation::CreateDirectory,
        }
    }

    /// Returns every remote path touched by this operation.
    pub fn paths(&self) -> Vec<&str> {
        match self {
            Self::Move { from, to } => vec![from.as_str(), to.as_str()],
            Self::List { path }
            | Self::Stat { path }
            | Self::Download { path, .. }
            | Self::Upload { path, .. }
            | Self::Delete { path }
            | Self::CreateDirectory { path } => vec![path.as_str()],
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for outbound SFTP.
pub struct OutboundSftpRequest {
    /// Opaque host-managed Connection reference used by this request.
    pub connection: WorkflowManagedResourceRef,
    /// Operation represented by this value.
    pub operation: OutboundSftpOperation,
}

impl OutboundSftpRequest {
    /// Returns every validation error found in this value.
    pub fn validation_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if self.connection.kind != WorkflowManagedResourceKind::Connection {
            errors.push("SFTP connection reference must use kind=connection".to_string());
        }
        if let Err(error) = self.connection.validate() {
            errors.push(error);
        }
        for path in self.operation.paths() {
            if let Err(error) = normalize_sftp_path(path) {
                errors.push(error);
            }
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of SFTP entry.
pub struct SftpEntry {
    /// Normalized path associated with this value.
    pub path: String,
    /// Kind discriminator for this value.
    pub kind: String,
    /// Size bytes associated with this `SftpEntry`.
    pub size_bytes: Option<u64>,
    /// Modified at associated with this `SftpEntry`.
    pub modified_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Response payload for outbound SFTP.
pub struct OutboundSftpResponse {
    /// Entries associated with this `OutboundSftpResponse`.
    pub entries: Vec<SftpEntry>,
    /// Entry associated with this `OutboundSftpResponse`.
    pub entry: Option<SftpEntry>,
    /// Blob reference addressed by this operation.
    pub blob: Option<BlobMetadata>,
}

#[cfg(test)]
#[path = "../tests/unit/sftp.rs"]
mod tests;
