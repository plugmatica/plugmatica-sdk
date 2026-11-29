
fn validate_backend(plugin_key: &str, backend: Option<&BackendPlugin>, errors: &mut Vec<String>) {
    let Some(backend) = backend else {
        return;
    };

    validate_package_artifact_path(
        &backend.entry_point,
        "backend.entryPoint",
        "backend/",
        errors,
    );

    validate_capabilities(&backend.capabilities, errors);
    validate_backend_descriptor(plugin_key, &backend.descriptor, errors);
}
fn validate_capabilities(capabilities: &[PluginCapability], errors: &mut Vec<String>) {
    let mut seen = HashSet::new();

    for (index, capability) in capabilities.iter().enumerate() {
        let identity = match capability {
            PluginCapability::ObjectRead {
                resource,
                operations,
            } => {
                validate_capability_identifier(
                    resource,
                    &format!("backend.capabilities[{index}].resource"),
                    errors,
                );
                validate_capability_operations(
                    operations,
                    &format!("backend.capabilities[{index}].operations"),
                    errors,
                );

                format!("object_read:{}", resource.trim().to_ascii_lowercase(),)
            }

            PluginCapability::ObjectWrite {
                resource,
                operations,
            } => {
                validate_capability_identifier(
                    resource,
                    &format!("backend.capabilities[{index}].resource"),
                    errors,
                );
                validate_capability_operations(
                    operations,
                    &format!("backend.capabilities[{index}].operations"),
                    errors,
                );

                format!("object_write:{}", resource.trim().to_ascii_lowercase(),)
            }

            PluginCapability::Storage { scope, operations } => {
                validate_storage_operations(
                    operations,
                    &format!("backend.capabilities[{index}].operations"),
                    errors,
                );

                format!("storage:{}", scope.as_str())
            }

            PluginCapability::EventEmit { event } => {
                validate_capability_identifier(
                    event,
                    &format!("backend.capabilities[{index}].event"),
                    errors,
                );

                format!("event_emit:{}", event.trim().to_ascii_lowercase(),)
            }

            PluginCapability::WorkflowExecute { workflow } => {
                let label = format!("backend.capabilities[{index}].workflow");
                match normalize_workflow_key(workflow) {
                    Ok(workflow) => format!("workflow_execute:{workflow}"),
                    Err(error) => {
                        errors.push(format!("{label} is invalid: {error}"));
                        format!("workflow_execute:invalid:{index}")
                    }
                }
            }

            PluginCapability::NetworkHttp { hosts, methods } => {
                let mut normalized_hosts = Vec::with_capacity(hosts.len());
                let mut seen_hosts = HashSet::new();
                if hosts.is_empty() {
                    errors.push(format!(
                        "backend.capabilities[{index}].hosts must contain at least one host"
                    ));
                }
                for (host_index, host) in hosts.iter().enumerate() {
                    match normalize_outbound_http_host_pattern(host) {
                        Ok(normalized) => {
                            if !seen_hosts.insert(normalized.clone()) {
                                errors.push(format!(
                                    "backend.capabilities[{index}].hosts contains duplicate host '{}'",
                                    normalized
                                ));
                            }
                            normalized_hosts.push(normalized);
                        }
                        Err(error) => errors.push(format!(
                            "backend.capabilities[{index}].hosts[{host_index}] is invalid: {error}"
                        )),
                    }
                }
                let mut normalized_methods = Vec::with_capacity(methods.len());
                let mut seen_methods = HashSet::new();
                if methods.is_empty() {
                    errors.push(format!(
                        "backend.capabilities[{index}].methods must contain at least one method"
                    ));
                }
                for (method_index, method) in methods.iter().enumerate() {
                    match normalize_outbound_http_method(method) {
                        Ok(normalized) => {
                            if !seen_methods.insert(normalized.clone()) {
                                errors.push(format!(
                                    "backend.capabilities[{index}].methods contains duplicate method '{}'",
                                    normalized
                                ));
                            }
                            normalized_methods.push(normalized);
                        }
                        Err(error) => errors.push(format!(
                            "backend.capabilities[{index}].methods[{method_index}] is invalid: {error}"
                        )),
                    }
                }
                normalized_hosts.sort();
                normalized_methods.sort();
                format!(
                    "network_http:{}:{}",
                    normalized_hosts.join(","),
                    normalized_methods.join(",")
                )
            }

            PluginCapability::NetworkSftp { operations, paths } => {
                let mut normalized_operations = Vec::new();
                let mut normalized_paths = Vec::new();
                let mut operation_set = HashSet::new();
                let mut path_set = HashSet::new();

                if operations.is_empty() {
                    errors.push(format!(
                        "backend.capabilities[{index}].operations must contain at least one operation"
                    ));
                }
                for operation in operations {
                    let operation = operation.as_str().to_string();
                    if !operation_set.insert(operation.clone()) {
                        errors.push(format!(
                            "backend.capabilities[{index}].operations contains duplicate operation '{}'",
                            operation
                        ));
                    }
                    normalized_operations.push(operation);
                }
                if paths.is_empty() {
                    errors.push(format!(
                        "backend.capabilities[{index}].paths must contain at least one path prefix"
                    ));
                }
                for (path_index, path) in paths.iter().enumerate() {
                    match normalize_sftp_path(path) {
                        Ok(path) => {
                            if !path_set.insert(path.clone()) {
                                errors.push(format!(
                                    "backend.capabilities[{index}].paths contains duplicate path '{}'",
                                    path
                                ));
                            }
                            normalized_paths.push(path);
                        }
                        Err(error) => errors.push(format!(
                            "backend.capabilities[{index}].paths[{path_index}] is invalid: {error}"
                        )),
                    }
                }
                normalized_operations.sort();
                normalized_paths.sort();
                format!(
                    "network_sftp:{}:{}",
                    normalized_operations.join(","),
                    normalized_paths.join(","),
                )
            }

            PluginCapability::NetworkSmtp { ports } => {
                if ports.is_empty() {
                    errors.push(format!("backend.capabilities[{index}].ports must not be empty"));
                }
                let mut normalized = ports.clone();
                if normalized.contains(&0) {
                    errors.push(format!("backend.capabilities[{index}].ports cannot contain zero"));
                }
                normalized.sort_unstable();
                let count = normalized.len();
                normalized.dedup();
                if normalized.len() != count {
                    errors.push(format!("backend.capabilities[{index}].ports contains duplicates"));
                }
                format!("network_smtp:{}", normalized.iter().map(u16::to_string).collect::<Vec<_>>().join(","))
            }

            PluginCapability::Use { capability } => {
                validate_capability_identifier(
                    capability,
                    &format!("backend.capabilities[{index}].capability"),
                    errors,
                );

                format!("use:{}", capability.trim().to_ascii_lowercase(),)
            }
        };

        if !seen.insert(identity.clone()) {
            errors.push(format!(
                "backend.capabilities contains duplicate capability '{}'",
                identity,
            ));
        }
    }
}

fn validate_capability_identifier(value: &str, label: &str, errors: &mut Vec<String>) {
    let value = value.trim();

    if value.is_empty() {
        errors.push(format!("{label} cannot be empty",));

        return;
    }

    if value.len() > 128 {
        errors.push(format!("{label} is too long",));

        return;
    }

    if !value
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.'))
    {
        errors.push(format!(
            "{label} '{}' contains unsupported characters",
            value,
        ));
        return;
    }

    if value.split('.').any(|segment| {
        segment.is_empty()
            || !segment
                .chars()
                .next()
                .is_some_and(|character| character.is_ascii_alphanumeric())
    }) {
        errors.push(format!(
            "{label} '{}' must contain non-empty dot-separated segments starting with an ASCII letter or digit",
            value,
        ));
    }
}

fn validate_actor_permissions(permissions: &[String], errors: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for (index, permission) in permissions.iter().enumerate() {
        validate_capability_identifier(permission, &format!("permissions[{index}]"), errors);
        let normalized = permission.trim().to_ascii_lowercase();
        if !normalized.is_empty() && !seen.insert(normalized.clone()) {
            errors.push(format!(
                "permissions contains duplicate actor permission '{}'",
                normalized
            ));
        }
    }
}

fn validate_capability_operations(operations: &[String], label: &str, errors: &mut Vec<String>) {
    if operations.is_empty() {
        errors.push(format!("{label} must contain at least one operation"));
        return;
    }

    let mut seen = HashSet::new();

    for (index, operation) in operations.iter().enumerate() {
        validate_capability_identifier(operation, &format!("{label}[{index}]"), errors);

        let normalized = operation.trim().to_ascii_lowercase();
        if !normalized.is_empty() && !seen.insert(normalized.clone()) {
            errors.push(format!(
                "{label} contains duplicate operation '{}'",
                normalized,
            ));
        }
    }
}

fn validate_storage_operations(
    operations: &[StorageOperation],
    label: &str,
    errors: &mut Vec<String>,
) {
    if operations.is_empty() {
        errors.push(format!("{label} must contain at least one operation"));
        return;
    }

    let mut seen = HashSet::new();
    for operation in operations {
        if !seen.insert(*operation) {
            errors.push(format!(
                "{label} contains duplicate operation '{}'",
                operation.as_str(),
            ));
        }
    }
}
fn validate_backend_descriptor(
    plugin_key: &str,
    descriptor: &PluginBackendDescriptor,
    errors: &mut Vec<String>,
) {
    for error in descriptor.current_contract_errors() {
        errors.push(format!("backend.descriptor {error}"));
    }

    let mut descriptor_routes = HashSet::new();

    for route in &descriptor.routes {
        validate_access_policy(&route.access, "backend.descriptor.routes[].access", errors);

        let method = match normalize_plugin_http_method(&route.method) {
            Ok(method) => method,

            Err(error) => {
                errors.push(format!("backend.descriptor.routes[].method: {error}"));

                continue;
            }
        };

        let path = route.path.trim();
        if path.starts_with("/_") {
            errors.push(format!(
                "backend descriptor route '{}' uses reserved host prefix '/_'",
                path,
            ));
        }
        validate_internal_path(path, "backend.descriptor.routes[].path", errors);

        // Handler is SDK-internal dispatch identity generated from the guest registry.
        validate_required_string(
            &route.handler,
            "backend.descriptor.routes[].handler",
            errors,
        );

        let pattern = match PluginRoutePattern::parse(path) {
            Ok(pattern) => pattern,

            Err(error) => {
                errors.push(format!(
                    "backend.descriptor.routes[].path '{}': {}",
                    path, error,
                ));

                continue;
            }
        };

        let route_key = format!("{method} {}", pattern.shape(),);

        if !descriptor_routes.insert(route_key.clone()) {
            errors.push(format!(
                "backend.descriptor.routes contains duplicate or ambiguous route '{}'",
                route_key,
            ));
        }
    }

    let mut entity_keys = HashSet::new();
    for entity in &descriptor.entities {
        validate_required_string(&entity.key, "backend.descriptor.entities[].key", errors);
        validate_access_policy(
            &entity.access,
            "backend.descriptor.entities[].access",
            errors,
        );
        if let Some(relationships) = &entity.relationships {
            validate_access_policy(
                &relationships.attach,
                "backend.descriptor.entities[].relationships.attach",
                errors,
            );
            validate_access_policy(
                &relationships.read,
                "backend.descriptor.entities[].relationships.read",
                errors,
            );
        }
        if !entity.key.trim().is_empty() && !entity_keys.insert(entity.key.trim().to_string()) {
            errors.push(format!(
                "backend.descriptor.entities contains duplicate key '{}'",
                entity.key
            ));
        }
        if entity.schema_version == 0 {
            errors.push(format!(
                "backend entity '{}' schemaVersion must be >= 1",
                entity.key
            ));
        }
        let id_count = entity.fields.iter().filter(|field| field.id).count();
        if id_count != 1 {
            errors.push(format!(
                "backend entity '{}' must define exactly one id field; found {}",
                entity.key, id_count
            ));
        }
        let mut field_names = HashSet::new();
        for field in &entity.fields {
            validate_required_string(
                &field.name,
                "backend.descriptor.entities[].fields[].name",
                errors,
            );
            if !field.name.trim().is_empty() && !field_names.insert(field.name.trim().to_string()) {
                errors.push(format!(
                    "backend entity '{}' contains duplicate field '{}'",
                    entity.key, field.name
                ));
            }
            if field.indexed && field.access.sensitivity != FieldSensitivity::Normal {
                errors.push(format!(
                    "backend entity '{}.{}' cannot index sensitive/secret data",
                    entity.key, field.name
                ));
            }
            validate_entity_ref_descriptor(
                field,
                &format!("backend entity '{}.{}'", entity.key, field.name),
                errors,
            );
            if field.access.sensitivity == FieldSensitivity::Secret
                && (field.access.read_capability.is_some()
                    || field.access.write_capability.is_some())
            {
                errors.push(format!(
                      "backend entity '{}.{}' is secret; secret fields cannot declare cross-plugin capabilities",
                      entity.key, field.name
                  ));
            }
        }
        for (operation, access) in &entity.operation_access {
            if !plugmatica_protocol::EntityDescriptor::STANDARD_OPERATIONS.contains(&operation.as_str())
            {
                errors.push(format!(
                    "backend entity '{}' restricts unknown standard operation '{}'",
                    entity.key, operation
                ));
            }
            validate_access_policy(
                access,
                "backend.descriptor.entities[].operationAccess",
                errors,
            );
        }
    }
    let mut augmentation_keys = HashSet::new();
    for augmentation in &descriptor.entity_augmentations {
        validate_required_string(
            &augmentation.key,
            "backend.descriptor.entityAugmentations[].key",
            errors,
        );
        if !augmentation.key.trim().is_empty()
            && !augmentation_keys.insert(augmentation.key.trim().to_string())
        {
            errors.push(format!(
                "backend.descriptor.entityAugmentations contains duplicate key '{}'",
                augmentation.key
            ));
        }
        if augmentation.schema_version == 0 {
            errors.push(format!(
                "backend entity augmentation '{}' schemaVersion must be >= 1",
                augmentation.key
            ));
        }
        validate_required_string(
            augmentation.target.plugin(),
            "backend.descriptor.entityAugmentations[].target.plugin",
            errors,
        );
        match &augmentation.target {
            plugmatica_protocol::EntityAugmentationTarget::Entity { entity, .. } => {
                validate_required_string(
                    entity,
                    "backend.descriptor.entityAugmentations[].target.entity",
                    errors,
                );
            }
            plugmatica_protocol::EntityAugmentationTarget::Augmentation { augmentation, .. } => {
                validate_required_string(
                    augmentation,
                    "backend.descriptor.entityAugmentations[].target.augmentation",
                    errors,
                );
            }
        }
        let mut field_names = HashSet::new();
        for field in &augmentation.fields {
            validate_required_string(
                &field.name,
                "backend.descriptor.entityAugmentations[].fields[].name",
                errors,
            );
            if field.id {
                errors.push(format!(
                    "backend entity augmentation '{}.{}' cannot declare an id field",
                    augmentation.key, field.name
                ));
            }
            if !field.nullable {
                errors.push(format!(
                        "backend entity augmentation '{}.{}' must be nullable until augmentation migrations/defaults are supported",
                        augmentation.key, field.name
                    ));
            }
            if field.access.sensitivity == FieldSensitivity::Secret {
                errors.push(format!(
                    "backend entity augmentation '{}.{}' cannot be secret",
                    augmentation.key, field.name
                ));
            }
            if !field.name.trim().is_empty() && !field_names.insert(field.name.trim().to_string()) {
                errors.push(format!(
                    "backend entity augmentation '{}' contains duplicate field '{}'",
                    augmentation.key, field.name
                ));
            }
            if field.indexed && field.access.sensitivity != FieldSensitivity::Normal {
                errors.push(format!(
                    "backend entity augmentation '{}.{}' cannot index sensitive/secret data",
                    augmentation.key, field.name
                ));
            }
            validate_entity_ref_descriptor(
                field,
                &format!(
                    "backend entity augmentation '{}.{}'",
                    augmentation.key, field.name
                ),
                errors,
            );
            if field.access.sensitivity == FieldSensitivity::Secret
                && (field.access.read_capability.is_some()
                    || field.access.write_capability.is_some())
            {
                errors.push(format!(
                        "backend entity augmentation '{}.{}' is secret; secret fields cannot declare cross-plugin capabilities",
                        augmentation.key, field.name
                    ));
            }
        }
    }

    validate_callable_descriptors(&descriptor.commands, "commands", errors);
    validate_callable_descriptors(&descriptor.queries, "queries", errors);
    validate_callable_descriptors(&descriptor.jobs, "jobs", errors);

    let mut custom_operations = HashSet::new();
    for operation in &descriptor.custom_operations {
        validate_required_string(
            &operation.surface,
            "backend.descriptor.customOperations[].surface",
            errors,
        );
        validate_required_string(
            &operation.operation,
            "backend.descriptor.customOperations[].operation",
            errors,
        );
        validate_required_string(
            &operation.handler,
            "backend.descriptor.customOperations[].handler",
            errors,
        );
        validate_access_policy(
            &operation.access,
            "backend.descriptor.customOperations[].access",
            errors,
        );
        let identity = (
            operation.surface.trim().to_string(),
            operation.operation.trim().to_string(),
        );
        if !identity.0.is_empty()
            && !identity.1.is_empty()
            && !custom_operations.insert(identity.clone())
        {
            errors.push(format!(
                "backend.descriptor.customOperations contains duplicate operation '{}:{}'",
                identity.0, identity.1
            ));
        }
    }

    let mut provider_points = HashSet::new();
    for provider in &descriptor.provider_points {
        validate_required_string(
            &provider.key,
            "backend.descriptor.providerPoints[].key",
            errors,
        );
        validate_access_policy(
            &provider.access,
            "backend.descriptor.providerPoints[].access",
            errors,
        );
        validate_backend_contract_definition(
            &provider.contract,
            &format!(
                "backend.descriptor.providerPoints[{}].contract",
                provider.key
            ),
            errors,
        );
        if !provider.key.trim().is_empty()
            && !provider_points.insert(provider.key.trim().to_string())
        {
            errors.push(format!(
                "backend.descriptor.providerPoints contains duplicate key '{}'",
                provider.key
            ));
        }
    }

    let mut events = HashSet::new();
    for event in &descriptor.events {
        validate_required_string(&event.key, "backend.descriptor.events[].key", errors);
        validate_access_policy(&event.access, "backend.descriptor.events[].access", errors);
        if !event.key.trim().is_empty() && !events.insert(event.key.trim().to_string()) {
            errors.push(format!(
                "backend.descriptor.events contains duplicate key '{}'",
                event.key
            ));
        }
    }

    validate_unique_registration_keys(
        descriptor
            .provider_contributions
            .iter()
            .map(|value| value.key.as_str()),
        "backend.descriptor.providerContributions",
        errors,
    );
    for contribution in &descriptor.provider_contributions {
        errors.extend(
            contribution
                .target
                .validation_errors(&format!(
                    "backend.descriptor.providerContributions[{}].target",
                    contribution.key
                ))
                .into_iter()
                .map(|error| format!("backend.descriptor {error}")),
        );
        if let Some(plugin) = contribution.target.direct_plugin() {
            validate_required_string(
                plugin,
                &format!(
                    "backend.descriptor.providerContributions[{}].target.plugin",
                    contribution.key
                ),
                errors,
            );
        }
        validate_required_string(
            &contribution.target.provider,
            &format!(
                "backend.descriptor.providerContributions[{}].target.provider",
                contribution.key
            ),
            errors,
        );
        validate_required_string(
            &contribution.handler,
            &format!(
                "backend.descriptor.providerContributions[{}].handler",
                contribution.key
            ),
            errors,
        );
        validate_backend_contract_requirement(
            &contribution.contract,
            &format!(
                "backend.descriptor.providerContributions[{}].contract",
                contribution.key
            ),
            errors,
        );

        if contribution.target.direct_plugin() != Some(plugin_key.trim()) {
            continue;
        }

        let Some(point) = descriptor
            .provider_points
            .iter()
            .find(|point| point.key.trim() == contribution.target.provider.trim())
        else {
            errors.push(format!(
                "backend provider contribution '{}' targets local provider '{}' but that provider point is not declared",
                contribution.key, contribution.target.provider
            ));
            continue;
        };

        errors.extend(
            point
                .contract
                .compatibility_errors(
                    &contribution.contract,
                    &format!("backend provider contribution '{}'", contribution.key),
                )
                .into_iter()
                .map(|error| format!("backend.descriptor {error}")),
        );
    }

    for point in descriptor
        .provider_points
        .iter()
        .filter(|point| !point.multiple)
    {
        let local_count = descriptor
            .provider_contributions
            .iter()
            .filter(|contribution| {
                contribution.target.direct_plugin() == Some(plugin_key.trim())
                    && contribution.target.provider.trim() == point.key.trim()
            })
            .count();
        if local_count > 1 {
            errors.push(format!(
                "backend provider point '{}' allows a single contribution, but {local_count} local contributions are declared",
                point.key
            ));
        }
    }
    validate_unique_registration_keys(
        descriptor
            .subscriptions
            .iter()
            .map(|value| value.key.as_str()),
        "backend.descriptor.subscriptions",
        errors,
    );
    validate_unique_registration_keys(
        descriptor
            .operation_hooks
            .iter()
            .map(|value| value.key.as_str()),
        "backend.descriptor.operationHooks",
        errors,
    );

    for hook in &descriptor.operation_hooks {
        errors.extend(
            hook.target
                .validation_errors(&format!("backend operation hook '{}'.target", hook.key)),
        );
        if hook.phases.is_empty() {
            errors.push(format!(
                "backend operation hook '{}' must declare at least one phase",
                hook.key
            ));
        }
    }
}

fn validate_entity_ref_descriptor(
    field: &plugmatica_protocol::EntityFieldDescriptor,
    label: &str,
    errors: &mut Vec<String>,
) {
    match (field.kind, field.entity_ref.as_ref()) {
        (plugmatica_protocol::EntityFieldKind::EntityRef, Some(target)) => {
            if let Err(error) = target.validate() {
                errors.push(format!("{label} has invalid entityRef target: {error}"));
            }
        }
        (plugmatica_protocol::EntityFieldKind::EntityRef, None) => errors.push(format!(
            "{label} is EntityRef and must declare entityRef plugin/entity metadata"
        )),
        (_, Some(_)) => errors.push(format!(
            "{label} declares entityRef metadata but is not an EntityRef field"
        )),
        (_, None) => {}
    }
}

fn validate_callable_descriptors(
    values: &[plugmatica_protocol::BackendCallableDescriptor],
    label: &str,
    errors: &mut Vec<String>,
) {
    let mut keys = HashSet::new();
    for value in values {
        validate_required_string(
            &value.key,
            &format!("backend.descriptor.{label}[].key"),
            errors,
        );
        validate_required_string(
            &value.handler,
            &format!("backend.descriptor.{label}[].handler"),
            errors,
        );
        validate_access_policy(
            &value.access,
            &format!("backend.descriptor.{label}[].access"),
            errors,
        );
        if let Some(contract) = &value.contract {
            errors.extend(contract.validation_errors(&format!(
                "backend.descriptor.{label}[].contract"
            )));
        }
        if !value.key.trim().is_empty() && !keys.insert(value.key.trim().to_string()) {
            errors.push(format!(
                "backend.descriptor.{label} contains duplicate key '{}'",
                value.key
            ));
        }
    }
}

fn validate_unique_registration_keys<'a>(
    keys: impl Iterator<Item = &'a str>,
    label: &str,
    errors: &mut Vec<String>,
) {
    let mut seen = HashSet::new();
    for key in keys {
        validate_required_string(key, &format!("{label}[].key"), errors);
        if !key.trim().is_empty() && !seen.insert(key.trim().to_string()) {
            errors.push(format!("{label} contains duplicate key '{}'", key));
        }
    }
}

fn validate_access_policy(access: &AccessPolicy, label: &str, errors: &mut Vec<String>) {
    if access.visibility == ExtensionVisibility::Protected {
        if access
            .capability
            .as_deref()
            .map(str::trim)
            .unwrap_or_default()
            .is_empty()
        {
            errors.push(format!("{label} protected visibility requires capability"));
        }
    } else if access.capability.is_some() {
        errors.push(format!(
            "{label}.capability is only valid for protected visibility"
        ));
    }
    if access
        .required_scope
        .as_deref()
        .is_some_and(|value| value.trim().is_empty())
    {
        errors.push(format!("{label}.requiredScope cannot be empty"));
    }
}

fn descriptor_external_target_plugins<'a>(
    descriptor: &'a PluginBackendDescriptor,
    owner: &'a str,
) -> HashSet<&'a str> {
    let owner = owner.trim();
    let mut targets = HashSet::new();
    for value in &descriptor.entity_augmentations {
        let target = value.target.plugin().trim();
        if !target.is_empty() && target != owner {
            targets.insert(target);
        }
    }

    for value in &descriptor.provider_contributions {
        if let Some(target) = value.target.direct_plugin() {
            if target != owner {
                targets.insert(target);
            }
        }
    }
    for value in &descriptor.subscriptions {
        let target = value.target.plugin.trim();
        // The reserved host-managed relationship deletion selector is not a
        // dependency on a plugin literally named "*". Only this exact
        // selector is exempt: all other external event targets still require
        // a concrete declared dependency. The backend graph independently
        // enforces the exact relationships.authorize manifest capability.
        if target == plugmatica_protocol::RELATIONSHIP_DELETE_SOURCE
            && value.target.event == plugmatica_protocol::RELATIONSHIP_DELETE_EVENT
        {
            continue;
        }
        if !target.is_empty() && target != owner {
            targets.insert(target);
        }
    }
    for value in &descriptor.operation_hooks {
        if let Some(target) = value.target.direct_plugin() {
            if target != owner {
                targets.insert(target);
            }
        }
    }
    targets
}
