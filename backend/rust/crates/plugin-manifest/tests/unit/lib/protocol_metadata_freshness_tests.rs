use super::*;
#[test]
fn checked_in_protocol_metadata_is_current() {
    let expected: ProtocolMetadata =
        serde_json::from_str(include_str!("../../../protocol-metadata.json"))
            .expect("checked-in protocol metadata must deserialize");
    assert_eq!(expected, ProtocolMetadata::current());
}
