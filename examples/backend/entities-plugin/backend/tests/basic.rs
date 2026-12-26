use plugmatica_example_entities::{register_plugin, Customer};
use plugmatica_sdk::{EntityAugmentationTarget, PluginEntity};
use plugmatica_testing::{assert_descriptor_valid, registry_from};

#[test]
fn entity_contract_is_valid() {
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);

    let descriptor = Customer::descriptor();
    assert_eq!(descriptor.schema_version, 2);
    assert!(descriptor
        .removed_fields
        .iter()
        .any(|field| field.name == "legacyCode"));
    assert!(descriptor
        .fields
        .iter()
        .any(|field| field.rename_from.as_deref() == Some("displayName")));
    let parent = descriptor
        .fields
        .iter()
        .find(|field| field.name == "parent")
        .expect("parent field");
    let owner = parent.entity_ref.as_ref().expect("typed entity owner");
    assert_eq!(owner.plugin, "plugmatica.example-entities");
    assert_eq!(owner.entity, "customer");

    let augmentation = registry
        .descriptor()
        .entity_augmentations
        .into_iter()
        .find(|item| item.key == "customer.analytics")
        .expect("analytics augmentation");
    assert_eq!(
        augmentation.target,
        EntityAugmentationTarget::Entity {
            plugin: "plugmatica.example-entities".into(),
            entity: "customer".into(),
        }
    );
    assert!(augmentation
        .fields
        .iter()
        .any(|field| field.name == "externalScore"));
}
