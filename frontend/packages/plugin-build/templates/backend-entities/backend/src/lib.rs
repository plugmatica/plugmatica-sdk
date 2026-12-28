use plugmatica_sdk::prelude::*;

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(
    name = "customer",
    version = 2,
    visibility = "public",
    removed_field = "legacyCode"
)]
#[serde(rename_all = "camelCase")]
pub struct Customer {
    #[plugin_id]
    pub id: PluginId,
    #[plugin_index]
    pub account_code: String,
    #[plugin_rename(from = "displayName")]
    pub legal_name: String,
    #[plugin_sensitive(
        read_capability = "customer.private.read",
        write_capability = "customer.private.write"
    )]
    pub private_email: Option<String>,
    #[plugin_secret]
    pub integration_secret: Option<String>,
    // References this starter's *own* entity: no other plugin is required.
    #[plugin_entity_ref(plugin = "plugmatica.example-entities", entity = "customer")]
    pub parent: Option<EntityRef>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerAnalytics {
    pub external_score: Option<i64>,
}

impl PluginEntityAugmentation for CustomerAnalytics {
    fn descriptor() -> EntityAugmentationDescriptor {
        EntityAugmentationDescriptor {
            key: "customer.analytics".to_string(),
            schema_version: 1,
            target: EntityAugmentationTarget::Entity {
                plugin: "plugmatica.example-entities".to_string(),
                entity: "customer".to_string(),
            },
            fields: vec![EntityFieldDescriptor {
                name: "externalScore".to_string(),
                rename_from: None,
                migration: None,
                creation_default: None,
                kind: EntityFieldKind::Integer,
                entity_ref: None,
                nullable: true,
                id: false,
                indexed: false,
                access: Default::default(),
            }],
            removed_fields: vec![],
        }
    }
}

fn list_customers(ctx: PluginContext, request: Request) -> Result<Response> {
    #[derive(Deserialize)]
    struct Params {
        after: Option<String>,
    }
    let params: Params = request.query()?;
    let mut query = EntityQuery::new().limit(50);
    if let Some(after) = params.after {
        query = query.after_pid(after);
    }
    let rows = ctx.data().repository::<Customer>().list(query)?;
    Response::ok().json(
        rows.into_iter()
            .map(|row| {
                json!({
                    "pid": row.pid,
                    "revision": row.revision,
                    "customer": row.value,
                })
            })
            .collect::<Vec<_>>(),
    )
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .entity_with_access::<Customer>(EntityAccessProfile::inherit().for_operation(
            EntityOperation::Delete,
            AccessPolicy::public().requiring_scope("customer.delete"),
        ))
        .entity_augmentation::<CustomerAnalytics>()
        .route(Method::Get, "/customers", list_customers);
}
