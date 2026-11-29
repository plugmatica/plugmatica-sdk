use super::*;

#[test]
fn validates_declared_target() {
    let target = EntityRefTarget::new("plugmatica.customer", "customer");
    let value = EntityRef::new("plugmatica.customer", "customer", "01JTEST")
        .expect("reference should be valid");
    assert!(value.validate_target(&target).is_ok());
    assert!(value
        .validate_target(&EntityRefTarget::new("plugmatica.documents", "document"))
        .is_err());
}
