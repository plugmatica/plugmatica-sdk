use super::*;
use serde_json::json;

fn limits() -> BlobLimits {
    BlobLimits {
        max_blob_bytes: 1024,
        write_chunk_bytes: 256,
        max_open_streams_per_invocation: 8,
        pending_ttl_seconds: 3600,
    }
}

#[test]
fn blob_ref_is_an_opaque_validated_string() {
    let blob = BlobRef::parse("018f57f6-7ac0-7ec4-97f4-29d3d59de001")
        .expect("UUID-shaped blob reference should be valid");
    assert_eq!(
        serde_json::to_value(&blob).expect("serialize blob reference"),
        json!("018f57f6-7ac0-7ec4-97f4-29d3d59de001")
    );
    assert!(BlobRef::parse("s3://bucket/object").is_err());
    assert!(serde_json::from_value::<BlobRef>(json!("../content")).is_err());
}

#[test]
fn sha256_checksum_requires_canonical_hex() {
    assert!(BlobChecksum::sha256("a".repeat(SHA256_HEX_BYTES)).is_ok());
    assert!(BlobChecksum::sha256("not-a-checksum").is_err());
}

#[test]
fn create_request_enforces_metadata_and_host_limits() {
    let request = BlobCreateRequest {
        storage_class: BlobStorageClass::Durable,
        file_name: Some("report.pdf".to_string()),
        content_type: Some("application/pdf".to_string()),
        expected_size_bytes: Some(2048),
        expected_checksum: None,
    };

    assert!(request
        .validation_errors(&limits())
        .iter()
        .any(|error| error.contains("exceeds the host limit")));
}

#[test]
fn limits_reject_impossible_configuration() {
    let invalid = BlobLimits {
        max_blob_bytes: 10,
        write_chunk_bytes: 20,
        max_open_streams_per_invocation: 8,
        pending_ttl_seconds: 0,
    };
    let errors = invalid.validation_errors();
    assert!(errors.iter().any(|error| error.contains("cannot exceed")));
    assert!(errors
        .iter()
        .any(|error| error.contains("pendingTtlSeconds")));
}

#[test]
fn limits_reject_sizes_that_cannot_be_persisted() {
    let invalid = BlobLimits {
        max_blob_bytes: i64::MAX as u64 + 1,
        write_chunk_bytes: 1,
        max_open_streams_per_invocation: 8,
        pending_ttl_seconds: 1,
    };

    assert!(invalid
        .validation_errors()
        .iter()
        .any(|error| error.contains("durable metadata limit")));
}

#[test]
fn transfer_grants_are_revisioned_and_ttl_bounded() {
    let invalid = BlobTransferGrantRequest {
        blob: BlobRef::parse("blob-1").unwrap(),
        expected_revision: 0,
        operation: BlobTransferOperation::Upload,
        expires_in_seconds: Some(301),
    };
    let errors = invalid.validation_errors(300);
    assert!(errors
        .iter()
        .any(|error| error.contains("expectedRevision")));
    assert!(errors
        .iter()
        .any(|error| error.contains("expiresInSeconds")));
}

#[test]
fn limits_reject_unbounded_pending_lifetimes() {
    let invalid = BlobLimits {
        max_blob_bytes: 1,
        write_chunk_bytes: 1,
        max_open_streams_per_invocation: 8,
        pending_ttl_seconds: MAX_BLOB_PENDING_TTL_SECONDS + 1,
    };

    assert!(invalid
        .validation_errors()
        .iter()
        .any(|error| error.contains("pendingTtlSeconds cannot exceed")));
}

#[test]
fn limits_reject_chunks_above_the_binary_abi_ceiling() {
    let invalid = BlobLimits {
        max_blob_bytes: u64::from(MAX_BLOB_STREAM_CHUNK_BYTES) + 1,
        write_chunk_bytes: MAX_BLOB_STREAM_CHUNK_BYTES + 1,
        max_open_streams_per_invocation: 8,
        pending_ttl_seconds: 1,
    };

    assert!(invalid
        .validation_errors()
        .iter()
        .any(|error| error.contains("stream ABI limit")));
}
