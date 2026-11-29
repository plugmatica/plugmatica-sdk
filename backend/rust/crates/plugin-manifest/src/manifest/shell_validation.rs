
fn validate_shell(manifest: &PluginManifest, errors: &mut Vec<String>) {
    let shell = &manifest.shell;

    validate_unique_keys(
        shell.apps.iter().map(|app| app.key.as_str()),
        "shell.apps",
        errors,
    );
    validate_unique_keys(
        shell.pages.iter().map(|page| page.key.as_str()),
        "shell.pages",
        errors,
    );
    validate_unique_paths(
        shell.apps.iter().map(|app| app.path.as_str()),
        "shell.apps",
        errors,
    );
    validate_unique_paths(
        shell.pages.iter().map(|page| page.path.as_str()),
        "shell.pages",
        errors,
    );
    validate_unique_keys(
        shell.guest_surfaces.iter().map(|surface| surface.key.as_str()),
        "shell.guestSurfaces",
        errors,
    );

    for app in &shell.apps {
        validate_required_string(&app.key, "shell.apps[].key", errors);
        validate_required_string(
            &app.label,
            &format!("shell.apps[{}].label", app.key),
            errors,
        );
        validate_internal_path(&app.path, &format!("shell.apps[{}].path", app.key), errors);
        validate_permission_references(
            &app.permissions,
            &format!("shell.apps[{}].permissions", app.key),
            errors,
        );

        let mut navigation_keys = HashSet::new();
        for item in &app.navigation {
            validate_navigation_item(
                item,
                "shell.apps[].navigation",
                &mut navigation_keys,
                errors,
            );
        }
    }

    let mut navigation_keys = HashSet::new();
    for item in &shell.navigation {
        validate_navigation_item(item, "shell.navigation", &mut navigation_keys, errors);
    }

    let page_keys = shell
        .pages
        .iter()
        .map(|page| page.key.trim())
        .filter(|key| !key.is_empty())
        .collect::<HashSet<_>>();
    let declared_actor_permissions = manifest
        .permissions
        .iter()
        .map(|permission| permission.trim().to_ascii_lowercase())
        .filter(|permission| !permission.is_empty())
        .collect::<HashSet<_>>();
    for surface in &shell.guest_surfaces {
        validate_required_string(
            &surface.key,
            "shell.guestSurfaces[].key",
            errors,
        );
        validate_required_string(
            &surface.page_key,
            &format!("shell.guestSurfaces[{}].pageKey", surface.key),
            errors,
        );
        if !surface.page_key.trim().is_empty()
            && !page_keys.contains(surface.page_key.trim())
        {
            errors.push(format!(
                "shell.guestSurfaces[{}].pageKey '{}' does not reference a page declared by this package",
                surface.key, surface.page_key
            ));
        }
        validate_permission_references(
            &surface.capabilities,
            &format!("shell.guestSurfaces[{}].capabilities", surface.key),
            errors,
        );
        for capability in &surface.capabilities {
            let normalized = capability.trim().to_ascii_lowercase();
            if !normalized.is_empty() && !declared_actor_permissions.contains(&normalized) {
                errors.push(format!(
                    "shell.guestSurfaces[{}].capabilities '{}' must be declared in manifest.permissions",
                    surface.key, capability
                ));
            }
        }
        if surface.modes.is_empty() {
            errors.push(format!(
                "shell.guestSurfaces[{}].modes must contain at least one supported guest mode",
                surface.key
            ));
        }
    }

    for page in &shell.pages {
        validate_required_string(&page.key, "shell.pages[].key", errors);
        let direct_app_key = page.app_key.trim();
        let capability_target = page.app_target.as_ref();
        if direct_app_key.is_empty() && capability_target.is_none() {
            errors.push(format!(
                "shell.pages[{}] must declare either appKey or appTarget",
                page.key
            ));
        }
        if !direct_app_key.is_empty() && capability_target.is_some() {
            errors.push(format!(
                "shell.pages[{}] cannot declare both appKey and appTarget",
                page.key
            ));
        }
        if let Some(target) = capability_target {
            validate_required_string(
                &target.key,
                &format!("shell.pages[{}].appTarget.key", page.key),
                errors,
            );
        }

        // Direct appKey targets retain concrete dependency semantics. appTarget
        // is provider-independent and is resolved against the enabled shell app graph.
        validate_federated_module(
            &page.module,
            &format!("shell.pages[{}].module", page.key),
            errors,
        );
        validate_internal_path(
            &page.path,
            &format!("shell.pages[{}].path", page.key),
            errors,
        );
        validate_permission_references(
            &page.permissions,
            &format!("shell.pages[{}].permissions", page.key),
            errors,
        );
        validate_module_is_exposed(
            manifest.frontend.as_ref(),
            &page.module,
            &format!("shell.pages[{}].module", page.key),
            errors,
        );
    }
}

fn validate_navigation_item(
    item: &ShellNavigationItem,
    label: &str,
    seen_keys: &mut HashSet<String>,
    errors: &mut Vec<String>,
) {
    validate_required_string(&item.key, &format!("{label}[].key"), errors);
    validate_required_string(&item.label, &format!("{label}[{}].label", item.key), errors);
    validate_internal_path(&item.path, &format!("{label}[{}].path", item.key), errors);
    validate_permission_references(
        &item.permissions,
        &format!("{label}[{}].permissions", item.key),
        errors,
    );

    let direct_app_key = item
        .app_key
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if item.app_key.is_some() && direct_app_key.is_none() {
        errors.push(format!("{label}[{}].appKey must not be empty", item.key));
    }
    if direct_app_key.is_some() && item.app_target.is_some() {
        errors.push(format!(
            "{label}[{}] cannot declare both appKey and appTarget",
            item.key
        ));
    }
    if let Some(target) = item.app_target.as_ref() {
        validate_required_string(
            &target.key,
            &format!("{label}[{}].appTarget.key", item.key),
            errors,
        );
    }

    if let Some(placement) = item.placement.as_ref() {
        let before = placement.before.as_deref().map(str::trim).filter(|value| !value.is_empty());
        let after = placement.after.as_deref().map(str::trim).filter(|value| !value.is_empty());
        if before.is_some() && after.is_some() {
            errors.push(format!(
                "{label}[{}].placement must specify only one of before or after",
                item.key
            ));
        }
        if placement.before.is_some() && before.is_none() {
            errors.push(format!("{label}[{}].placement.before must not be empty", item.key));
        }
        if placement.after.is_some() && after.is_none() {
            errors.push(format!("{label}[{}].placement.after must not be empty", item.key));
        }
    }

    let key = item.key.trim();
    if !key.is_empty() && !seen_keys.insert(key.to_string()) {
        errors.push(format!("{label} contains duplicate key '{key}'"));
    }

    for child in &item.children {
        validate_navigation_item(child, label, seen_keys, errors);
    }
}

fn validate_permission_references(permissions: &[String], label: &str, errors: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for (index, permission) in permissions.iter().enumerate() {
        validate_capability_identifier(permission, &format!("{label}[{index}]"), errors);
        let normalized = permission.trim().to_ascii_lowercase();
        if !normalized.is_empty() && !seen.insert(normalized.clone()) {
            errors.push(format!("{label} contains duplicate permission '{normalized}'"));
        }
    }
}

fn validate_module_is_exposed(
    frontend: Option<&FrontendPlugin>,
    module: &str,
    label: &str,
    errors: &mut Vec<String>,
) {
    let Some(frontend) = frontend else {
        errors.push(format!("{label} requires a frontend block"));
        return;
    };

    if !frontend.exposes.iter().any(|expose| expose == module) {
        errors.push(format!(
            "{label} '{}' is not declared in frontend.exposes",
            module
        ));
    }
}

fn validate_contract_definition(
    contract: &ExtensionContractDefinition,
    label: &str,
    errors: &mut Vec<String>,
) {
    validate_required_string(&contract.id, &format!("{label}.id"), errors);
    validate_semver(&contract.version, &format!("{label}.version"), errors);
}

fn validate_contract_requirement(
    contract: &ExtensionContractRequirement,
    label: &str,
    errors: &mut Vec<String>,
) {
    validate_required_string(&contract.id, &format!("{label}.id"), errors);
    validate_semver_requirement(&contract.version, &format!("{label}.version"), errors);
}

fn validate_backend_contract_definition(
    contract: &BackendContractDefinition,
    label: &str,
    errors: &mut Vec<String>,
) {
    errors.extend(contract.validation_errors(label));
}

fn validate_backend_contract_requirement(
    contract: &BackendContractRequirement,
    label: &str,
    errors: &mut Vec<String>,
) {
    errors.extend(contract.validation_errors(label));
}

fn validate_semver(value: &str, label: &str, errors: &mut Vec<String>) {
    if let Err(error) = Version::parse(value.trim()) {
        errors.push(format!("{label} must be a semantic version: {error}"));
    }
}

fn validate_semver_requirement(value: &str, label: &str, errors: &mut Vec<String>) {
    if let Err(error) = VersionReq::parse(value.trim()) {
        errors.push(format!(
            "{label} must be a valid semantic-version requirement: {error}"
        ));
    }
}

fn validate_module_name(value: &str, errors: &mut Vec<String>) {
    validate_required_string(value, "frontend.moduleName", errors);

    let value = value.trim();
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return;
    };

    if !(first.is_ascii_alphabetic() || first == '_')
        || !chars.all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        errors.push(
            "frontend.moduleName must start with an ASCII letter or underscore and contain only ASCII letters, digits, and underscores"
                .to_string(),
        );
    }
}

fn validate_plugin_key(value: &str, label: &str, errors: &mut Vec<String>) {
    let value = value.trim();
    if value.is_empty() {
        errors.push(format!("{label} cannot be empty"));
        return;
    }

    if !value.chars().all(|character| {
        character.is_ascii_lowercase()
            || character.is_ascii_digit()
            || matches!(character, '.' | '-' | '_')
    }) || !value
        .chars()
        .next()
        .is_some_and(|character| character.is_ascii_lowercase() || character.is_ascii_digit())
    {
        errors.push(format!(
            "{label} must use lowercase ASCII letters, digits, dots, hyphens, or underscores"
        ));
    }
}

fn validate_package_artifact_path(
    value: &str,
    label: &str,
    required_prefix: &str,
    errors: &mut Vec<String>,
) {
    let value = value.trim();
    if value.is_empty() {
        errors.push(format!("{label} cannot be empty"));
        return;
    }

    if value.starts_with('/')
        || value.starts_with("//")
        || value.contains('\u{005c}')
        || value.contains("://")
        || value.contains('?')
        || value.contains('#')
        || value
            .split('/')
            .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        errors.push(format!(
            "{label} must be a safe package-relative artifact path"
        ));
        return;
    }

    if !value.starts_with(required_prefix) {
        errors.push(format!("{label} must be located under '{required_prefix}'"));
    }
}

fn validate_federated_module(module: &str, label: &str, errors: &mut Vec<String>) {
    let module = module.trim();
    if module.is_empty() {
        errors.push(format!("{label} cannot be empty"));
        return;
    }

    if !module.starts_with("./") || module.len() <= 2 {
        errors.push(format!("{label} must start with './' and name a module"));
    }

    if module.contains('\u{005c}')
        || module
            .split('/')
            .any(|segment| segment == ".." || segment.is_empty())
    {
        errors.push(format!("{label} contains an invalid module path"));
    }
}

fn validate_unique_keys<'a>(
    keys: impl Iterator<Item = &'a str>,
    label: &str,
    errors: &mut Vec<String>,
) {
    let mut seen = HashSet::new();

    for key in keys {
        let normalized = key.trim();
        if !normalized.is_empty() && !seen.insert(normalized.to_string()) {
            errors.push(format!("{label} contains duplicate key '{normalized}'"));
        }
    }
}

fn validate_unique_paths<'a>(
    paths: impl Iterator<Item = &'a str>,
    label: &str,
    errors: &mut Vec<String>,
) {
    let mut seen = HashSet::new();

    for path in paths {
        let normalized = path.trim();
        if !normalized.is_empty() && !seen.insert(normalized.to_string()) {
            errors.push(format!("{label} contains duplicate path '{normalized}'"));
        }
    }
}

fn validate_required_string(value: &str, label: &str, errors: &mut Vec<String>) {
    if value.trim().is_empty() {
        errors.push(format!("{label} cannot be empty"));
    }
}

fn validate_optional_string(value: Option<&str>, label: &str, errors: &mut Vec<String>) {
    if value.is_some_and(|value| value.trim().is_empty()) {
        errors.push(format!("{label} cannot be empty when supplied"));
    }
}

fn validate_metadata(value: &Value, label: &str, errors: &mut Vec<String>) {
    if !value.is_null() && !value.is_object() {
        errors.push(format!("{label} must be an object or null"));
    }
}

fn validate_internal_path(path: &str, label: &str, errors: &mut Vec<String>) {
    let path = path.trim();

    if path.is_empty() {
        errors.push(format!("{label} cannot be empty"));
        return;
    }

    if !path.starts_with('/') {
        errors.push(format!("{label} must start with '/'"));
    }

    let normalized = if path == "/" {
        "/"
    } else {
        path.trim_end_matches('/')
    };
    let host_owned = normalized == "/"
        || normalized == "/plugins"
        || normalized.starts_with("/plugins/")
        || normalized == "/login"
        || normalized.starts_with("/login/")
        || normalized == "/api"
        || normalized.starts_with("/api/")
        || normalized == "/assets"
        || normalized.starts_with("/assets/")
        || normalized == "/files"
        || normalized.starts_with("/files/")
        || normalized.starts_with("/_");
    if host_owned {
        errors.push(format!("{label} uses a reserved host-owned path"));
    }

    if path.starts_with("//")
        || path.contains("://")
        || path.contains('?')
        || path.contains('#')
        || path.split('/').any(|segment| segment == "..")
    {
        errors.push(format!("{label} must be an internal application path"));
    }
}

fn default_order() -> i32 {
    1000
}

fn default_true() -> bool {
    true
}
