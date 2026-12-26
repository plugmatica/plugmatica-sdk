use plugmatica_sdk::prelude::*;

// Deliberately extends Customer via public STRING targets and the required
// runtime manifest dependency. No Customer plugin package/source is imported.

fn publish_and_enqueue(ctx: PluginContext, payload: Value) -> Result<Value> {
    ctx.events()
        .publish("composition.changed", payload.clone())?;
    ctx.jobs().enqueue("composition.rebuild", payload.clone())?;
    Ok(json!({ "queued": true }))
}

fn call_customer(ctx: PluginContext, payload: Value) -> Result<Value> {
    ctx.plugins()
        .query("plugmatica.customer", "customer.get", payload)
}

fn rebuild(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({ "rebuilt": payload }))
}

fn customer_deleted(_ctx: PluginContext, _event: EventEnvelope) -> Result<()> {
    Ok(())
}

fn customer_updated(_ctx: PluginContext, _event: EventEnvelope) -> Result<()> {
    Ok(())
}

fn audit_update(
    _ctx: PluginContext,
    _operation: OperationInvocation,
) -> Result<OperationHookResponse> {
    Ok(OperationHookResponse::default())
}

fn local_decorator(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({ "source": "local", "input": payload }))
}

fn customer_decorator(_ctx: PluginContext, payload: Value) -> Result<Value> {
    Ok(json!({ "source": "documents", "input": payload }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .command("composition.publish", publish_and_enqueue)
        .command("composition.customer", call_customer)
        .event("composition.changed")
        .on_event(
            "composition.customer_deleted",
            BackendEventTarget::new("plugmatica.customer", "customer.deleted"),
            100,
            customer_deleted,
        )
        .on_entity_updated(
            "composition.customer_updated",
            "plugmatica.customer",
            "customer",
            100,
            customer_updated,
        )
        .operation_hook(
            "composition.customer_update_audit",
            Operations::entity("plugmatica.customer", "customer", "update"),
            [
                BackendOperationPhase::Before,
                BackendOperationPhase::After,
                BackendOperationPhase::Error,
                BackendOperationPhase::Finally,
            ],
            100,
            audit_update,
        )
        .provider_point(
            "composition.local_decorator",
            BackendContractDefinition::new("plugmatica.example.decorator", "1.0.0"),
            true,
        )
        .provide(
            "composition.local_decorator.default",
            ProviderTarget::new(
                "plugmatica.example-composition",
                "composition.local_decorator",
            ),
            BackendContractRequirement::new("plugmatica.example.decorator", "^1.0.0"),
            100,
            local_decorator,
        )
        .provide(
            "composition.customer_decorator",
            ProviderTarget::new("plugmatica.customer", "customer.decorator"),
            BackendContractRequirement::new("plugmatica.customer.decorator", "^1.0.0"),
            200,
            customer_decorator,
        )
        .job("composition.rebuild", rebuild);
}
