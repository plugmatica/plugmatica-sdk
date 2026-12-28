#[test]
fn migration_derive_emits_typed_backfills_with_serialized_field_names() {
    use plugmatica_protocol::{EntityFieldMigration, EntityMigrationValue};
    use serde::{Deserialize, Serialize};

    #[derive(Clone, Serialize, Deserialize, plugmatica_sdk::PluginEntity)]
    #[plugin_entity(name = "migration_fixture", version = 2)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        #[plugin_id]
        id: plugmatica_sdk::PluginId,
        stock_code: String,
        #[plugin_migrate(from = "stockCode")]
        barcode: String,
        #[plugin_migrate(value = -42)]
        quantity: i64,
        #[plugin_migrate(value = false)]
        enabled: bool,
        #[plugin_migrate(value = "legacy")]
        status: String,
    }
    let descriptor = <Fixture as plugmatica_sdk::PluginEntity>::descriptor();
    assert_eq!(descriptor.field("barcode").unwrap().migration, Some(EntityFieldMigration::Copy { field: "stockCode".into() }));
    assert_eq!(descriptor.field("quantity").unwrap().migration, Some(EntityFieldMigration::Constant { value: EntityMigrationValue::Integer(-42) }));
    assert_eq!(descriptor.field("enabled").unwrap().migration, Some(EntityFieldMigration::Constant { value: EntityMigrationValue::Boolean(false) }));
    assert_eq!(descriptor.field("status").unwrap().migration, Some(EntityFieldMigration::Constant { value: EntityMigrationValue::String("legacy".into()) }));
    assert!(descriptor.field("stockCode").unwrap().migration.is_none());
}


#[test]
fn creation_default_derive_preserves_separate_migration_policy() {
    use plugmatica_protocol::{EntityFieldDefault, EntityFieldMigration, EntityMigrationValue};
    use serde::{Deserialize, Serialize};

    #[derive(Clone, Serialize, Deserialize, plugmatica_sdk::PluginEntity)]
    #[plugin_entity(name = "default_fixture", version = 2)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        #[plugin_id]
        id: plugmatica_sdk::PluginId,
        stock_code: String,
        #[plugin_default(from = "stockCode")]
        #[plugin_migrate(value = "legacy")]
        barcode: String,
        #[plugin_default(value = -42)]
        quantity: i64,
        #[plugin_default(value = false)]
        enabled: bool,
        #[plugin_default(value = "available")]
        status: String,
    }
    let descriptor = <Fixture as plugmatica_sdk::PluginEntity>::descriptor();
    let barcode = descriptor.field("barcode").unwrap();
    assert_eq!(barcode.creation_default, Some(EntityFieldDefault::Copy { field: "stockCode".into() }));
    assert_eq!(barcode.migration, Some(EntityFieldMigration::Constant { value: EntityMigrationValue::String("legacy".into()) }));
    assert_eq!(descriptor.field("quantity").unwrap().creation_default, Some(EntityFieldDefault::Constant { value: EntityMigrationValue::Integer(-42) }));
    assert_eq!(descriptor.field("enabled").unwrap().creation_default, Some(EntityFieldDefault::Constant { value: EntityMigrationValue::Boolean(false) }));
    assert_eq!(descriptor.field("status").unwrap().creation_default, Some(EntityFieldDefault::Constant { value: EntityMigrationValue::String("available".into()) }));
    assert!(descriptor.field("stockCode").unwrap().creation_default.is_none());
}
