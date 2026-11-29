fn validate_configuration_variables(manifest: &PluginManifest, errors: &mut Vec<String>) {
    errors.extend(plugmatica_protocol::validate_configuration_variables(
        &manifest.key, &manifest.configuration_variables,
    ));
    if let Some(backend) = &manifest.backend {
        if manifest.configuration_variables != backend.descriptor.configuration_variables {
            errors.push("configurationVariables must exactly match the backend descriptor projection".into());
        }
    } else if !manifest.configuration_variables.is_empty() {
        errors.push("configurationVariables require a backend descriptor".into());
    }
}

fn validate_connection_types(manifest: &PluginManifest, errors: &mut Vec<String>) {
    let mut keys = HashSet::new();
    for descriptor in &manifest.connection_types {
        errors.extend(descriptor.validate(&manifest.key));
        if !keys.insert(descriptor.key.clone()) {
            errors.push(format!("connectionTypes contains duplicate key '{}'", descriptor.key));
        }
        if let Some(backend) = &manifest.backend {
            match backend
                .descriptor
                .connection_types
                .iter()
                .find(|candidate| candidate.key == descriptor.key)
            {
                None => errors.push(format!(
                    "connection type '{}' is not present in the backend descriptor",
                    descriptor.key
                )),
                Some(candidate) if candidate != descriptor => errors.push(format!(
                    "connection type '{}' must exactly match the backend descriptor projection",
                    descriptor.key
                )),
                Some(_) => {}
            }
        }
    }

    if let Some(backend) = &manifest.backend {
        for descriptor in &backend.descriptor.connection_types {
            if !manifest
                .connection_types
                .iter()
                .any(|candidate| candidate.key == descriptor.key)
            {
                errors.push(format!(
                    "backend connection type '{}' is missing from connectionTypes",
                    descriptor.key
                ));
            }
        }
    }
}

fn validate_workflow_nodes(manifest: &PluginManifest, errors: &mut Vec<String>) {
    let mut node_types = HashSet::new();
    for node in &manifest.workflow_nodes {
        errors.extend(node.validate(&manifest.key));
        let key = node.node_type.trim().to_ascii_lowercase();
        if !key.is_empty() && !node_types.insert(key.clone()) {
            errors.push(format!("workflowNodes contains duplicate node type '{key}'"));
        }
        if let Some(backend) = &manifest.backend {
            match &node.executor {
                Some(WorkflowNodeExecutor::Command { command }) => {
                    match backend
                        .descriptor
                        .commands
                        .iter()
                        .find(|item| item.key == *command)
                    {
                        None => errors.push(format!(
                            "workflow action '{}' references unknown backend command '{}'",
                            node.node_type, command
                        )),
                        Some(command)
                            if command.access.required_scope.as_ref().is_some_and(|scope| {
                                !node.required_scopes.contains(scope)
                            }) =>
                        {
                            errors.push(format!(
                                "workflow action '{}' must declare required scope '{}' from backend command '{}'",
                                node.node_type,
                                command.access.required_scope.as_deref().unwrap_or_default(),
                                command.key
                            ));
                        }
                        _ => {}
                    }
                }
                Some(WorkflowNodeExecutor::Job { job }) => {
                    match backend
                        .descriptor
                        .jobs
                        .iter()
                        .find(|item| item.key == *job)
                    {
                        None => errors.push(format!(
                            "workflow action '{}' references unknown backend job '{}'",
                            node.node_type, job
                        )),
                        Some(job)
                            if job.access.required_scope.as_ref().is_some_and(|scope| {
                                !node.required_scopes.contains(scope)
                            }) =>
                        {
                            errors.push(format!(
                                "workflow action '{}' must declare required scope '{}' from backend job '{}'",
                                node.node_type,
                                job.access.required_scope.as_deref().unwrap_or_default(),
                                job.key
                            ));
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
            if !matches!(
                node.trigger.as_ref(),
                Some(WorkflowTriggerSource::Event { .. })
            ) {
                match backend
                    .descriptor
                    .workflow_nodes
                    .iter()
                    .find(|candidate| candidate.node_type == node.node_type)
                {
                    None => errors.push(format!(
                        "workflow node '{}' is not present in the backend descriptor",
                        node.node_type
                    )),
                    Some(candidate) if candidate != node => errors.push(format!(
                        "workflow node '{}' must exactly match the backend descriptor projection",
                        node.node_type
                    )),
                    Some(_) => {}
                }
            }
            if let Some(WorkflowTriggerSource::Event { event }) = &node.trigger {
                let expected_node_type = format!(
                    "{}:trigger:event.{}",
                    manifest.key.trim().to_ascii_lowercase(),
                    event.trim().to_ascii_lowercase(),
                );
                if key != expected_node_type {
                    errors.push(format!(
                        "workflow trigger '{}' must use the owned event identity '{}'",
                        node.node_type, expected_node_type
                    ));
                }
                match backend
                    .descriptor
                    .events
                    .iter()
                    .find(|item| item.key == *event)
                {
                    None => errors.push(format!(
                        "workflow trigger '{}' references unknown backend event '{}'",
                        node.node_type, event
                    )),
                    Some(event_contract) => {
                        if !event_contract.workflow.triggerable {
                            errors.push(format!(
                                "workflow trigger '{}' references event '{}' which is not workflow-triggerable",
                                node.node_type, event
                            ));
                        }
                        if node.output_schema != event_contract.payload_schema {
                            errors.push(format!(
                                "workflow trigger '{}' outputSchema must match owned event '{}' payloadSchema",
                                node.node_type, event
                            ));
                        }
                        if node.contract_version != event_contract.contract_version {
                            errors.push(format!(
                                "workflow trigger '{}' contractVersion must match owned event '{}' contractVersion",
                                node.node_type, event
                            ));
                        }
                        if node.contract_fingerprint != event_contract.contract_fingerprint {
                            errors.push(format!(
                                "workflow trigger '{}' contractFingerprint must match owned event '{}' contractFingerprint",
                                node.node_type, event
                            ));
                        }
                        if event_contract.contract_fingerprint
                            != event_contract.generated_contract_fingerprint()
                        {
                            errors.push(format!(
                                "workflow trigger '{}' owned event '{}' contractFingerprint does not match its typed event contract",
                                node.node_type, event
                            ));
                        }
                        let mut expected_scopes = event_contract.workflow.required_scopes.clone();
                        expected_scopes.sort();
                        expected_scopes.dedup();
                        let mut actual_scopes = node.required_scopes.clone();
                        actual_scopes.sort();
                        actual_scopes.dedup();
                        if actual_scopes != expected_scopes {
                            errors.push(format!(
                                "workflow trigger '{}' requiredScopes must match owned event '{}' workflow.requiredScopes",
                                node.node_type, event
                            ));
                        }
                    }
                }
            }
        }
    }

    if let Some(backend) = &manifest.backend {
        for descriptor in &backend.descriptor.workflow_nodes {
            if descriptor.kind != WorkflowNodeKind::Action || descriptor.trigger.is_some() {
                errors.push(format!(
                    "backend workflow node '{}' must be an explicit action; event triggers are derived from owned event contracts",
                    descriptor.node_type
                ));
            }
            if descriptor.contract_fingerprint.is_empty() {
                errors.push(format!(
                    "backend workflow action '{}' requires an executable contract fingerprint",
                    descriptor.node_type
                ));
            }
            if !manifest
                .workflow_nodes
                .iter()
                .any(|candidate| candidate == descriptor)
            {
                errors.push(format!(
                    "backend workflow node '{}' is missing from workflowNodes",
                    descriptor.node_type
                ));
            }
        }
    }
}

fn validate_facets(manifest: &PluginManifest, errors: &mut Vec<String>) {
    if manifest.frontend.is_none() && manifest.backend.is_none() && manifest.localization.is_none() {
        errors.push(
            "plugin requires at least one executable/resource facet: frontend, backend, or localization"
                .to_string(),
        );
    }

    // Architecture is expressed by facet presence, never by a package kind.
    // Frontend and backend may coexist freely. Localization is also a facet and
    // may coexist with executable facets when a package intentionally ships
    // translation resources alongside its own code.
}

fn validate_dependencies(manifest: &PluginManifest, errors: &mut Vec<String>) {
    let mut dependency_keys = HashSet::new();

    for dependency in &manifest.dependencies.plugins {
        let key = dependency.key.trim();

        validate_plugin_key(key, "dependencies.plugins[].key", errors);

        if key == manifest.key.trim() {
            errors.push(format!(
                "dependencies.plugins[{key}] cannot depend on the declaring plugin itself"
            ));
        }

        if !key.is_empty() && !dependency_keys.insert(key.to_string()) {
            errors.push(format!(
                "dependencies.plugins contains duplicate key '{key}'"
            ));
        }

        validate_semver_requirement(
            &dependency.version,
            &format!("dependencies.plugins[{key}].version"),
            errors,
        );
    }

    if let Some(frontend) = &manifest.frontend {
        for extension in &frontend.extensions {
            let Some(target_plugin) = extension.target_plugin().map(str::trim) else {
                continue;
            };

            if target_plugin.is_empty() || target_plugin == manifest.key.trim() {
                continue;
            }

            if !manifest
                .dependencies
                .plugins
                .iter()
                .any(|dependency| dependency.key.trim() == target_plugin)
            {
                errors.push(format!(
                    "frontend.extensions[{}] targets plugin '{}' but no matching dependencies.plugins entry is declared",
                    extension.key(),
                    target_plugin
                ));
            }
        }
    }
    if let Some(backend) = &manifest.backend {
        for target_plugin in descriptor_external_target_plugins(&backend.descriptor, &manifest.key)
        {
            if !manifest
                .dependencies
                .plugins
                .iter()
                .any(|dependency| dependency.key.trim() == target_plugin)
            {
                errors.push(format!(
                            "backend descriptor targets plugin '{}' but no matching dependencies.plugins entry is declared",
                            target_plugin
                        ));
            }
        }
    }

    if let Some(i18n) = &manifest.i18n {
        for requirement in &i18n.requires {
            let namespace = requirement.namespace.trim();

            if namespace.is_empty()
                || namespace == manifest.key.trim()
                || is_reserved_namespace(namespace)
            {
                continue;
            }

            if !manifest
                .dependencies
                .plugins
                .iter()
                .any(|dependency| dependency.key.trim() == namespace)
            {
                errors.push(format!(
                    "i18n.requires namespace '{}' must have a matching dependencies.plugins entry",
                    namespace
                ));
            }
        }
    }
}

fn validate_frontend(manifest: &PluginManifest, errors: &mut Vec<String>) {
    let Some(frontend) = manifest.frontend.as_ref() else {
        return;
    };

    validate_package_artifact_path(
        &frontend.entry_point,
        "frontend.entryPoint",
        "frontend/",
        errors,
    );
    validate_module_name(&frontend.module_name, errors);

    let mut exposes = HashSet::new();
    for expose in &frontend.exposes {
        validate_federated_module(expose, "frontend.exposes[]", errors);
        let normalized = expose.trim();
        if !normalized.is_empty() && !exposes.insert(normalized.to_string()) {
            errors.push(format!(
                "frontend.exposes contains duplicate module '{normalized}'"
            ));
        }
    }

    for (index, style) in frontend.styles.iter().enumerate() {
        validate_package_artifact_path(
            style,
            &format!("frontend.styles[{index}]"),
            "frontend/",
            errors,
        );
    }

    validate_extension_definitions(frontend, errors);
    validate_extension_contributions(manifest, frontend, errors);
}

fn validate_extension_definitions(frontend: &FrontendPlugin, errors: &mut Vec<String>) {
    let mut surface_keys = HashSet::new();

    for surface in &frontend.extension_surfaces {
        validate_required_string(&surface.key, "frontend.extensionSurfaces[].key", errors);
        validate_contract_definition(
            &surface.contract,
            &format!("frontend.extensionSurfaces[{}].contract", surface.key),
            errors,
        );
        validate_metadata(
            &surface.metadata,
            &format!("frontend.extensionSurfaces[{}].metadata", surface.key),
            errors,
        );

        let identity = format!("{:?}:{}", surface.surface, surface.key.trim());
        if !surface.key.trim().is_empty() && !surface_keys.insert(identity) {
            errors.push(format!(
                "frontend.extensionSurfaces contains duplicate surface '{:?}:{}'",
                surface.surface, surface.key
            ));
        }

        let mut points = HashSet::new();
        for point in &surface.points {
            validate_required_string(
                &point.key,
                &format!("frontend.extensionSurfaces[{}].points[].key", surface.key),
                errors,
            );
            let key = point.key.trim();
            if !key.is_empty() && !points.insert(key.to_string()) {
                errors.push(format!(
                    "frontend.extensionSurfaces[{}].points contains duplicate key '{}'",
                    surface.key, key
                ));
            }

            let mut anchors = HashSet::new();
            for anchor in &point.owner_anchors {
                validate_required_string(
                    anchor,
                    &format!(
                        "frontend.extensionSurfaces[{}].points[{}].ownerAnchors[]",
                        surface.key, point.key
                    ),
                    errors,
                );
                let anchor = anchor.trim();
                if !anchor.is_empty() && !anchors.insert(anchor.to_string()) {
                    errors.push(format!(
                        "frontend.extensionSurfaces[{}].points[{}].ownerAnchors contains duplicate key '{}'",
                        surface.key, point.key, anchor
                    ));
                }
            }
        }

        let mut operations = HashSet::new();
        for operation in &surface.operations {
            validate_required_string(
                operation,
                &format!("frontend.extensionSurfaces[{}].operations[]", surface.key),
                errors,
            );
            let key = operation.trim();
            if !key.is_empty() && !operations.insert(key.to_string()) {
                errors.push(format!(
                    "frontend.extensionSurfaces[{}].operations contains duplicate key '{}'",
                    surface.key, key
                ));
            }
        }

        if surface.points.is_empty() && surface.operations.is_empty() {
            errors.push(format!(
                "frontend.extensionSurfaces[{}] must declare at least one point or operation",
                surface.key
            ));
        }
    }

    let mut event_keys = HashSet::new();
    for event in &frontend.extension_events {
        validate_required_string(&event.key, "frontend.extensionEvents[].key", errors);
        validate_contract_definition(
            &event.contract,
            &format!("frontend.extensionEvents[{}].contract", event.key),
            errors,
        );
        validate_metadata(
            &event.metadata,
            &format!("frontend.extensionEvents[{}].metadata", event.key),
            errors,
        );

        let key = event.key.trim();
        if !key.is_empty() && !event_keys.insert(key.to_string()) {
            errors.push(format!(
                "frontend.extensionEvents contains duplicate key '{key}'"
            ));
        }
    }

    let mut provider_keys = HashSet::new();
    for provider in &frontend.extension_providers {
        validate_required_string(&provider.key, "frontend.extensionProviders[].key", errors);
        validate_contract_definition(
            &provider.contract,
            &format!("frontend.extensionProviders[{}].contract", provider.key),
            errors,
        );
        validate_metadata(
            &provider.metadata,
            &format!("frontend.extensionProviders[{}].metadata", provider.key),
            errors,
        );

        let key = provider.key.trim();
        if !key.is_empty() && !provider_keys.insert(key.to_string()) {
            errors.push(format!(
                "frontend.extensionProviders contains duplicate key '{key}'"
            ));
        }
    }
}

fn validate_extension_contributions(
    manifest: &PluginManifest,
    frontend: &FrontendPlugin,
    errors: &mut Vec<String>,
) {
    let mut keys = HashSet::new();

    for extension in &frontend.extensions {
        let key = extension.key();
        validate_required_string(key, "frontend.extensions[].key", errors);

        if !key.trim().is_empty() && !keys.insert(key.trim().to_string()) {
            errors.push(format!(
                "frontend.extensions contains duplicate key '{}'",
                key.trim()
            ));
        }

        match (extension.target_plugin(), extension.target_capability()) {
            (Some(target_plugin), None) => validate_plugin_key(
                target_plugin,
                &format!("frontend.extensions[{key}].target.plugin"),
                errors,
            ),
            (None, Some(_)) => {}
            (Some(_), Some(_)) => errors.push(format!(
                "frontend.extensions[{key}].target must declare exactly one of 'plugin' or 'capability'"
            )),
            (None, None) => errors.push(format!(
                "frontend.extensions[{key}].target must declare either 'plugin' or 'capability'"
            )),
        }
        validate_federated_module(
            extension.module(),
            &format!("frontend.extensions[{key}].module"),
            errors,
        );

        if !frontend
            .exposes
            .iter()
            .any(|expose| expose == extension.module())
        {
            errors.push(format!(
                "frontend.extensions[{key}].module '{}' is not declared in frontend.exposes",
                extension.module()
            ));
        }

        validate_contract_requirement(
            extension.contract(),
            &format!("frontend.extensions[{key}].contract"),
            errors,
        );
        validate_optional_string(
            extension.label(),
            &format!("frontend.extensions[{key}].label"),
            errors,
        );
        validate_optional_string(
            extension.label_key(),
            &format!("frontend.extensions[{key}].labelKey"),
            errors,
        );
        validate_optional_string(
            extension.required_scope(),
            &format!("frontend.extensions[{key}].requiredScope"),
            errors,
        );
        validate_metadata(
            extension.metadata(),
            &format!("frontend.extensions[{key}].metadata"),
            errors,
        );

        match extension {
            PluginExtensionContribution::Ui { target, .. } => {
                validate_required_string(
                    &target.key,
                    &format!("frontend.extensions[{key}].target.key"),
                    errors,
                );
                validate_required_string(
                    &target.point,
                    &format!("frontend.extensions[{key}].target.point"),
                    errors,
                );

                if target.plugin.as_deref().is_some_and(|plugin| plugin.trim() == manifest.key.trim()) {
                    validate_local_surface_target(
                        frontend,
                        target.surface,
                        &target.key,
                        &[target.point.as_str()],
                        extension.contract(),
                        key,
                        errors,
                    );
                }
            }
            PluginExtensionContribution::OperationHook { target, phases, .. } => {
                validate_required_string(
                    &target.key,
                    &format!("frontend.extensions[{key}].target.key"),
                    errors,
                );
                validate_required_string(
                    &target.operation,
                    &format!("frontend.extensions[{key}].target.operation"),
                    errors,
                );

                if phases.is_empty() {
                    errors.push(format!("frontend.extensions[{key}].phases cannot be empty"));
                }

                let mut unique_phases = HashSet::new();
                for phase in phases {
                    if !unique_phases.insert(*phase) {
                        errors.push(format!(
                            "frontend.extensions[{key}].phases contains duplicate phase '{}'",
                            phase.as_str()
                        ));
                    }
                }

                if target.plugin.as_deref().is_some_and(|plugin| plugin.trim() == manifest.key.trim()) {
                    validate_local_operation_target(
                        frontend,
                        target.surface,
                        &target.key,
                        &target.operation,
                        extension.contract(),
                        key,
                        errors,
                    );
                }
            }
            PluginExtensionContribution::EventHandler { target, .. } => {
                validate_required_string(
                    &target.event,
                    &format!("frontend.extensions[{key}].target.event"),
                    errors,
                );

                if target.plugin.as_deref().is_some_and(|plugin| plugin.trim() == manifest.key.trim()) {
                    match frontend
                        .extension_events
                        .iter()
                        .find(|event| event.key.trim() == target.event.trim())
                    {
                        Some(event) => validate_contract_compatibility(
                            &event.contract,
                            extension.contract(),
                            &format!("frontend.extensions[{key}]"),
                            errors,
                        ),
                        None => errors.push(format!(
                            "frontend.extensions[{key}] targets local event '{}' but that event is not declared",
                            target.event
                        )),
                    }
                }
            }
            PluginExtensionContribution::Provider { target, .. } => {
                validate_required_string(
                    &target.provider,
                    &format!("frontend.extensions[{key}].target.provider"),
                    errors,
                );

                if target.plugin.as_deref().is_some_and(|plugin| plugin.trim() == manifest.key.trim()) {
                    match frontend
                        .extension_providers
                        .iter()
                        .find(|provider| provider.key.trim() == target.provider.trim())
                    {
                        Some(provider) => validate_contract_compatibility(
                            &provider.contract,
                            extension.contract(),
                            &format!("frontend.extensions[{key}]"),
                            errors,
                        ),
                        None => errors.push(format!(
                            "frontend.extensions[{key}] targets local provider '{}' but that provider is not declared",
                            target.provider
                        )),
                    }
                }
            }
        }
    }
}

fn validate_local_surface_target(
    frontend: &FrontendPlugin,
    surface_kind: ExtensionSurface,
    surface_key: &str,
    point_keys: &[&str],
    requirement: &ExtensionContractRequirement,
    extension_key: &str,
    errors: &mut Vec<String>,
) {
    let Some(surface) = frontend.extension_surfaces.iter().find(|surface| {
        surface.surface == surface_kind && surface.key.trim() == surface_key.trim()
    }) else {
        errors.push(format!(
            "frontend.extensions[{extension_key}] targets local surface '{:?}:{}' but that surface is not declared",
            surface_kind, surface_key
        ));
        return;
    };

    for point_key in point_keys {
        if !surface
            .points
            .iter()
            .any(|point| point.key.trim() == point_key.trim())
        {
            errors.push(format!(
                "frontend.extensions[{extension_key}] targets point '{}' not declared by local surface '{}':{:?}",
                point_key, surface.key, surface.surface
            ));
        }
    }

    validate_contract_compatibility(
        &surface.contract,
        requirement,
        &format!("frontend.extensions[{extension_key}]"),
        errors,
    );
}

fn validate_local_operation_target(
    frontend: &FrontendPlugin,
    surface_kind: ExtensionSurface,
    surface_key: &str,
    operation: &str,
    requirement: &ExtensionContractRequirement,
    extension_key: &str,
    errors: &mut Vec<String>,
) {
    let Some(surface) = frontend.extension_surfaces.iter().find(|surface| {
        surface.surface == surface_kind && surface.key.trim() == surface_key.trim()
    }) else {
        errors.push(format!(
            "frontend.extensions[{extension_key}] targets local surface '{:?}:{}' but that surface is not declared",
            surface_kind, surface_key
        ));
        return;
    };

    if !surface
        .operations
        .iter()
        .any(|candidate| candidate.trim() == operation.trim())
    {
        errors.push(format!(
            "frontend.extensions[{extension_key}] targets operation '{}' not declared by local surface '{}':{:?}",
            operation, surface.key, surface.surface
        ));
    }

    validate_contract_compatibility(
        &surface.contract,
        requirement,
        &format!("frontend.extensions[{extension_key}]"),
        errors,
    );
}

fn validate_contract_compatibility(
    definition: &ExtensionContractDefinition,
    requirement: &ExtensionContractRequirement,
    label: &str,
    errors: &mut Vec<String>,
) {
    if definition.id.trim() != requirement.id.trim() {
        errors.push(format!(
            "{label}.contract id '{}' does not match target contract '{}'",
            requirement.id, definition.id
        ));
        return;
    }

    let Ok(version) = Version::parse(definition.version.trim()) else {
        return;
    };
    let Ok(requirement) = VersionReq::parse(requirement.version.trim()) else {
        return;
    };

    if !requirement.matches(&version) {
        errors.push(format!(
            "{label}.contract version requirement '{}' does not accept target version '{}'",
            requirement, version
        ));
    }
}
