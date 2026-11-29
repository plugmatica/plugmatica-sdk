use super::*;

#[test]
fn custom_sort_automatically_uses_offset_paging() {
    let query = EntityQuery::new().sort("updatedAt", true).into_protocol();
    assert_eq!(query.offset, Some(0));
    assert_eq!(query.after_pid, None);
    assert_eq!(query.sort.len(), 1);
    assert_eq!(query.sort[0].field, "updatedAt");
    assert!(query.sort[0].descending);
}

#[test]
fn custom_sort_preserves_explicit_offset() {
    let query = EntityQuery::new()
        .offset(100)
        .sort("name", false)
        .into_protocol();
    assert_eq!(query.offset, Some(100));
}

#[test]
fn custom_sort_does_not_hide_conflicting_cursor_paging() {
    let query = EntityQuery::new()
        .after_pid("01TEST")
        .sort("name", false)
        .into_protocol();
    assert_eq!(query.after_pid.as_deref(), Some("01TEST"));
    assert_eq!(query.offset, Some(0));
}
