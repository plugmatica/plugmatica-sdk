use super::*;

#[test]
fn workflow_keys_are_normalized_and_structural() {
    assert_eq!(
        normalize_workflow_key(" Documents.Reindex ").unwrap(),
        "documents.reindex"
    );
    assert!(normalize_workflow_key("documents..reindex").is_err());
    assert!(normalize_workflow_key("documents/reindex").is_err());
    assert!(normalize_workflow_key("_documents.reindex").is_err());
}
