use crate::PluginExecutionScope;
use serde::{de::Error as _, Deserialize, Deserializer, Serialize, Serializer};
use std::{fmt, str::FromStr};

/// Maximum supported blob ref bytes.
pub const MAX_BLOB_REF_BYTES: usize = 128;
/// Maximum supported blob file name bytes.
pub const MAX_BLOB_FILE_NAME_BYTES: usize = 512;
/// Maximum supported blob content type bytes.
pub const MAX_BLOB_CONTENT_TYPE_BYTES: usize = 255;
/// Public constant for SHA-256 hex bytes.
pub const SHA256_HEX_BYTES: usize = 64;
/// Hard ABI ceiling for one guest/host binary transfer. This keeps every raw
/// memory copy representable by the WASM i32 ABI and bounds host allocation.
pub const MAX_BLOB_STREAM_CHUNK_BYTES: u32 = 8 * 1024 * 1024;
/// Maximum supported blob pending TTL seconds.
pub const MAX_BLOB_PENDING_TTL_SECONDS: u64 = 10 * 365 * 24 * 60 * 60;
/// Maximum supported blob transfer grant TTL seconds.
pub const MAX_BLOB_TRANSFER_GRANT_TTL_SECONDS: u64 = 24 * 60 * 60;

/// Opaque host-issued reference to managed binary content.
///
/// A `BlobRef` is deliberately not a filesystem path, URL, bucket key or
/// provider identifier. Plugins may persist and return it, but only the host
/// can resolve it to physical content.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BlobRef(String);

impl BlobRef {
    /// Parses and validates the supplied value.
    pub fn parse(value: impl Into<String>) -> Result<Self, String> {
        let value = value.into();
        let normalized = value.trim();

        if normalized.is_empty() {
            return Err("blob reference cannot be empty".to_string());
        }
        if normalized.len() > MAX_BLOB_REF_BYTES {
            return Err(format!("blob reference exceeds {MAX_BLOB_REF_BYTES} bytes"));
        }
        if !normalized
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
        {
            return Err(format!(
                "blob reference '{}' contains unsupported characters",
                normalized,
            ));
        }

        Ok(Self(normalized.to_string()))
    }

    /// Returns str for this value.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Consumes this value and returns string.
    pub fn into_string(self) -> String {
        self.0
    }
}

impl fmt::Display for BlobRef {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl FromStr for BlobRef {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        Self::parse(value)
    }
}

impl Serialize for BlobRef {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for BlobRef {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = String::deserialize(deserializer)?;
        Self::parse(value).map_err(D::Error::custom)
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported blob state values.
pub enum BlobState {
    /// Content exists in a pending, not-yet-committed state.
    Pending,
    /// Content has been committed and is available for normal reads.
    Committed,
    /// Content has been logically deleted.
    Deleted,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported blob storage class values.
pub enum BlobStorageClass {
    #[default]
    /// Durable content retained through the managed storage provider.
    Durable,
    /// Short-lived content stored through the temporary storage class.
    Temporary,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
/// Supported blob checksum algorithm values.
pub enum BlobChecksumAlgorithm {
    /// Selects the SHA-256 form of `BlobChecksumAlgorithm`.
    Sha256,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of blob checksum.
pub struct BlobChecksum {
    /// Checksum algorithm used for the value.
    pub algorithm: BlobChecksumAlgorithm,
    /// Payload value.
    pub value: String,
}

impl BlobChecksum {
    /// Creates and validates a lowercase hexadecimal SHA-256 checksum.
    pub fn sha256(value: impl Into<String>) -> Result<Self, String> {
        let checksum = Self {
            algorithm: BlobChecksumAlgorithm::Sha256,
            value: value.into().trim().to_ascii_lowercase(),
        };
        let errors = checksum.validation_errors();
        if errors.is_empty() {
            Ok(checksum)
        } else {
            Err(errors.join("; "))
        }
    }

    /// Returns every validation error found in this value.
    pub fn validation_errors(&self) -> Vec<String> {
        match self.algorithm {
            BlobChecksumAlgorithm::Sha256 => {
                if self.value.len() != SHA256_HEX_BYTES
                    || !self
                        .value
                        .bytes()
                        .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
                {
                    vec![format!(
                        "SHA-256 checksum must contain exactly {SHA256_HEX_BYTES} hexadecimal characters"
                    )]
                } else {
                    Vec::new()
                }
            }
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of blob owner.
pub struct BlobOwner {
    /// Plugin key that owns or targets this value.
    pub plugin: String,
    /// Execution or ownership scope associated with this value.
    pub scope: PluginExecutionScope,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of blob metadata.
pub struct BlobMetadata {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Owner identity and scope for this value.
    pub owner: BlobOwner,
    /// State associated with this `BlobMetadata`.
    pub state: BlobState,
    /// Storage class used for the blob.
    pub storage_class: BlobStorageClass,
    /// Optimistic-concurrency revision.
    pub revision: i64,
    /// Optional file name associated with the blob.
    pub file_name: Option<String>,
    /// Optional media type for the content.
    pub content_type: Option<String>,
    /// Expected content size in bytes, when known.
    pub expected_size_bytes: Option<u64>,
    /// Number of content bytes uploaded so far.
    pub uploaded_bytes: u64,
    /// Whether all expected content has been uploaded.
    pub content_complete: bool,
    /// Content checksum, when supplied or calculated.
    pub checksum: Option<BlobChecksum>,
    /// UTC timestamp at which this value was created.
    pub created_at: String,
    /// UTC timestamp at which this value was last updated.
    pub updated_at: String,
    /// UTC timestamp at which this value was committed, when applicable.
    pub committed_at: Option<String>,
    /// UTC timestamp at which this value was deleted, when applicable.
    pub deleted_at: Option<String>,
    /// UTC timestamp at which this value expires, when applicable.
    pub expires_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob create.
pub struct BlobCreateRequest {
    #[serde(default)]
    /// Storage class used for the blob.
    pub storage_class: BlobStorageClass,
    /// Optional file name associated with the blob.
    pub file_name: Option<String>,
    /// Optional media type for the content.
    pub content_type: Option<String>,
    /// Expected content size in bytes, when known.
    pub expected_size_bytes: Option<u64>,
    /// Expected checksum associated with this `BlobCreateRequest`.
    pub expected_checksum: Option<BlobChecksum>,
}

impl BlobCreateRequest {
    /// Returns every validation error found in this value.
    pub fn validation_errors(&self, limits: &BlobLimits) -> Vec<String> {
        let mut errors = Vec::new();

        if self.file_name.as_deref().is_some_and(|value| {
            value.trim().is_empty()
                || value.len() > MAX_BLOB_FILE_NAME_BYTES
                || value
                    .chars()
                    .any(|character| character.is_control() || matches!(character, '/' | '\\'))
        }) {
            errors.push(format!(
                "fileName must contain 1 to {MAX_BLOB_FILE_NAME_BYTES} bytes and cannot contain control characters or path separators"
            ));
        }
        if self.content_type.as_deref().is_some_and(|value| {
            value.trim().is_empty()
                || value.len() > MAX_BLOB_CONTENT_TYPE_BYTES
                || value.chars().any(|character| character.is_control())
        }) {
            errors.push(format!(
                "contentType must contain 1 to {MAX_BLOB_CONTENT_TYPE_BYTES} non-control characters when supplied"
            ));
        }
        if self
            .expected_size_bytes
            .is_some_and(|size| size > limits.max_blob_bytes)
        {
            errors.push(format!(
                "expectedSizeBytes exceeds the host limit of {} bytes",
                limits.max_blob_bytes,
            ));
        }
        if let Some(checksum) = &self.expected_checksum {
            errors.extend(checksum.validation_errors());
        }

        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob commit.
pub struct BlobCommitRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Revision that must still be current for the operation to proceed.
    pub expected_revision: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob stat.
pub struct BlobStatRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob delete.
pub struct BlobDeleteRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Revision that must still be current for the operation to proceed.
    pub expected_revision: i64,
}

/// Opens an invocation-scoped writer for an existing pending blob.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BlobWriterOpenRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Revision that must still be current for the operation to proceed.
    pub expected_revision: i64,
}

/// Opaque invocation-scoped writer returned by the host management layer.
///
/// The handle is valid only during the current guest invocation. Binary bytes
/// are written with the dedicated stream ABI rather than JSON host calls.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BlobWriterHandle {
    /// Invocation-scoped host handle.
    pub handle: u32,
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Maximum number of bytes accepted in one stream operation.
    pub max_chunk_bytes: u32,
    /// Maximum total blob size accepted by the host.
    pub max_blob_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob writer finish.
pub struct BlobWriterFinishRequest {
    /// Invocation-scoped host handle.
    pub handle: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob writer drop.
pub struct BlobWriterDropRequest {
    /// Invocation-scoped host handle.
    pub handle: u32,
}

/// Opens an invocation-scoped reader for committed blob content.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BlobReaderOpenRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of blob reader handle.
pub struct BlobReaderHandle {
    /// Invocation-scoped host handle.
    pub handle: u32,
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Size bytes associated with this `BlobReaderHandle`.
    pub size_bytes: u64,
    /// Maximum number of bytes accepted in one stream operation.
    pub max_chunk_bytes: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob reader drop.
pub struct BlobReaderDropRequest {
    /// Invocation-scoped host handle.
    pub handle: u32,
}

/// Browser-facing transfer operation authorized by a plugin invocation.
///
/// A grant never changes blob ownership. It only allows the invocation's
/// current actor to move bytes directly between the browser and the host for a
/// short period, without proxying content through WASM.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum BlobTransferOperation {
    /// Selects the upload form of `BlobTransferOperation`.
    Upload,
    /// Selects the download form of `BlobTransferOperation`.
    Download,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Request payload for blob transfer grant.
pub struct BlobTransferGrantRequest {
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Revision that must still be current for the operation to proceed.
    pub expected_revision: i64,
    /// Operation represented by this value.
    pub operation: BlobTransferOperation,
    #[serde(default)]
    /// Expires in seconds associated with this `BlobTransferGrantRequest`.
    pub expires_in_seconds: Option<u64>,
}

/// Opaque, actor-bound authorization for one browser transfer route.
///
/// `url_path` is deliberately relative so deployments remain free to choose
/// their public origin. Upload grants are single-use; download grants may be
/// reused by the same actor until expiry to support browser retries.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BlobTransferGrant {
    /// Token associated with this `BlobTransferGrant`.
    pub token: String,
    /// Blob reference addressed by this operation.
    pub blob: BlobRef,
    /// Operation represented by this value.
    pub operation: BlobTransferOperation,
    /// URL path associated with this `BlobTransferGrant`.
    pub url_path: String,
    /// UTC timestamp at which this value expires, when applicable.
    pub expires_at: String,
}

impl BlobTransferGrantRequest {
    /// Returns every validation error found in this value.
    pub fn validation_errors(&self, max_ttl_seconds: u64) -> Vec<String> {
        let mut errors = Vec::new();
        if self.expected_revision < 1 {
            errors.push("expectedRevision must be greater than zero".to_string());
        }
        if max_ttl_seconds == 0 || max_ttl_seconds > MAX_BLOB_TRANSFER_GRANT_TTL_SECONDS {
            errors.push(format!(
                "host transfer grant TTL must be between 1 and {MAX_BLOB_TRANSFER_GRANT_TTL_SECONDS} seconds"
            ));
        }
        if self
            .expires_in_seconds
            .is_some_and(|ttl| ttl == 0 || ttl > max_ttl_seconds)
        {
            errors.push(format!(
                "expiresInSeconds must be between 1 and {max_ttl_seconds} seconds"
            ));
        }
        errors
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
/// Wire-format representation of blob limits.
pub struct BlobLimits {
    /// Maximum total blob size accepted by the host.
    pub max_blob_bytes: u64,
    /// Write chunk bytes associated with this `BlobLimits`.
    pub write_chunk_bytes: u32,
    /// Maximum allowed open streams per invocation.
    pub max_open_streams_per_invocation: u32,
    /// Pending TTL seconds associated with this `BlobLimits`.
    pub pending_ttl_seconds: u64,
}

impl BlobLimits {
    /// Returns every validation error found in this value.
    pub fn validation_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if self.max_blob_bytes == 0 {
            errors.push("maxBlobBytes must be greater than zero".to_string());
        }
        if self.max_blob_bytes > i64::MAX as u64 {
            errors.push(format!(
                "maxBlobBytes cannot exceed the durable metadata limit of {} bytes",
                i64::MAX,
            ));
        }
        if self.write_chunk_bytes == 0 {
            errors.push("writeChunkBytes must be greater than zero".to_string());
        }
        if self.write_chunk_bytes > MAX_BLOB_STREAM_CHUNK_BYTES {
            errors.push(format!(
                "writeChunkBytes cannot exceed the stream ABI limit of {MAX_BLOB_STREAM_CHUNK_BYTES} bytes"
            ));
        }
        if u64::from(self.write_chunk_bytes) > self.max_blob_bytes {
            errors.push("writeChunkBytes cannot exceed maxBlobBytes".to_string());
        }
        if self.max_open_streams_per_invocation == 0 {
            errors.push("maxOpenStreamsPerInvocation must be greater than zero".to_string());
        }
        if self.max_open_streams_per_invocation > 1024 {
            errors.push("maxOpenStreamsPerInvocation cannot exceed 1024".to_string());
        }
        if self.pending_ttl_seconds == 0 {
            errors.push("pendingTtlSeconds must be greater than zero".to_string());
        }
        if self.pending_ttl_seconds > MAX_BLOB_PENDING_TTL_SECONDS {
            errors.push(format!(
                "pendingTtlSeconds cannot exceed {MAX_BLOB_PENDING_TTL_SECONDS} seconds",
            ));
        }
        errors
    }
}

#[cfg(test)]
#[path = "../tests/unit/blob.rs"]
mod tests;
