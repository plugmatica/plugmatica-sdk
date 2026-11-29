use super::*;

#[test]
fn path_prefixes_are_segment_aware() {
    assert!(sftp_path_matches("/inbox", "/inbox/customer/a.csv"));
    assert!(sftp_path_matches("/inbox", "/inbox"));
    assert!(!sftp_path_matches("/inbox", "/inbox-archive/a.csv"));
    assert!(!sftp_path_matches("/inbox", "/inbox/../secret"));
}

#[test]
fn request_rejects_relative_or_traversing_paths() {
    for path in ["relative/file", "/allowed/../secret", "/double//slash"] {
        let request = OutboundSftpRequest {
            connection: WorkflowManagedResourceRef {
                kind: WorkflowManagedResourceKind::Connection,
                id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
            },
            operation: OutboundSftpOperation::Stat {
                path: path.to_string(),
            },
        };
        assert!(!request.validation_errors().is_empty(), "accepted {path}");
    }
}

#[test]
fn request_wire_shape_contains_only_control_data_and_blob_reference() {
    let request = OutboundSftpRequest {
        connection: WorkflowManagedResourceRef {
            kind: WorkflowManagedResourceKind::Connection,
            id: "7c414214-23d3-4cc2-84d5-5362bccd750a".into(),
        },
        operation: OutboundSftpOperation::Upload {
            path: "/outbox/customers.ndjson".to_string(),
            blob: BlobRef::parse("01J-SFTP-BLOB").unwrap(),
        },
    };
    assert_eq!(
        serde_json::to_value(request).unwrap(),
        serde_json::json!({
            "connection": {
                "kind": "connection",
                "id": "7c414214-23d3-4cc2-84d5-5362bccd750a"
            },
            "operation": {
                "kind": "upload",
                "path": "/outbox/customers.ndjson",
                "blob": "01J-SFTP-BLOB"
            }
        })
    );
}
