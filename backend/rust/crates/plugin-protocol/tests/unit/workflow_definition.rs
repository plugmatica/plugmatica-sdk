use super::*;

#[test]
fn node_type_identity_is_structural() {
    assert_eq!(
        normalize_workflow_node_type(" Plugmatica.Customer:Trigger:Customer.Created ").unwrap(),
        "plugmatica.customer:trigger:customer.created"
    );
    assert!(normalize_workflow_node_type("plugmatica.customer:task:create").is_err());
    assert!(normalize_workflow_node_type("plugmatica.customer:action").is_err());
    assert!(normalize_workflow_node_type("plugmatica/customer:action:create").is_err());
}
#[test]
fn workflow_node_label_is_backward_compatible_and_omitted_when_absent() {
    let node: WorkflowGraphNode = serde_json::from_value(serde_json::json!({
        "id":"start",
        "type":"plugmatica.core:trigger:manual",
        "config":{},
        "inputMappings":{}
    }))
    .unwrap();
    assert_eq!(node.label, None);
    let serialized = serde_json::to_value(&node).unwrap();
    assert!(serialized.get("label").is_none());
}
