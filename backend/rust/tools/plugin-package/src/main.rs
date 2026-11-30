use anyhow::{bail, Context, Result};
use plugmatica_manifest::{PluginManifest, PLUGIN_MANIFEST_VERSION};
use plugmatica_protocol::{PluginBackendDescriptor, PLUGIN_PROTOCOL_VERSION};
use serde_json::Value;
use std::{env, fs, path::{Path, PathBuf}};

const USAGE: &str = "usage:\n  plugin-package pack <plugin-root> <package-root>\n  plugin-package install <plugin-root> <bundle-root>";

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let command = args.next().context(USAGE)?.to_string_lossy().to_string();
    let source = args.next().map(PathBuf::from).context(USAGE)?;
    let destination = args.next().map(PathBuf::from).context(USAGE)?;
    if args.next().is_some() { bail!(USAGE); }

    let package = validate_source(&source)?;
    let package_root = match command.as_str() {
        "pack" => destination,
        "install" => destination.join(&package.manifest.key).join(&package.manifest.version),
        _ => bail!(USAGE),
    };
    assemble(&source, &package_root, &package.manifest)?;
    println!(
        "packaged {}@{} -> {}",
        package.manifest.key,
        package.manifest.version,
        package_root.display()
    );
    Ok(())
}

struct ValidatedPackage {
    manifest: PluginManifest,
}

fn validate_source(root: &Path) -> Result<ValidatedPackage> {
    let source_path = root.join("manifest.source.json");
    let mut source: Value = serde_json::from_slice(
        &fs::read(&source_path).with_context(|| format!("failed to read {}", source_path.display()))?
    ).with_context(|| format!("invalid JSON in {}", source_path.display()))?;

    let source_object = source.as_object_mut().context("manifest.source.json must be a JSON object")?;
    for compiler_owned in ["kind", "manifestVersion", "protocolVersion"] {
        if source_object.contains_key(compiler_owned) {
            bail!(
                "manifest.source.json must omit {compiler_owned}; architecture is derived from facets and protocol metadata is compiler-owned"
            );
        }
    }
    source_object.insert("manifestVersion".to_string(), serde_json::json!(PLUGIN_MANIFEST_VERSION));
    source_object.insert("protocolVersion".to_string(), serde_json::json!(PLUGIN_PROTOCOL_VERSION));

    let backend = source.get("backend").and_then(Value::as_object)
        .context("manifest.source.json must contain a backend object")?;
    if backend.contains_key("descriptor") {
        bail!("manifest.source.json must not contain backend.descriptor; it is generated from plugin.wasm");
    }

    let descriptor_path = root.join("backend/descriptor.json");
    let descriptor: PluginBackendDescriptor = serde_json::from_slice(
        &fs::read(&descriptor_path).with_context(|| format!("failed to read {}", descriptor_path.display()))?
    ).with_context(|| format!("invalid backend descriptor {}", descriptor_path.display()))?;
    let descriptor_errors = descriptor.current_contract_errors();
    if !descriptor_errors.is_empty() {
        bail!("backend descriptor is invalid:\n- {}", descriptor_errors.join("\n- "));
    }

    source.get_mut("backend").and_then(Value::as_object_mut)
        .expect("backend object checked above")
        .insert("descriptor".to_string(), serde_json::to_value(&descriptor)?);
    let manifest = PluginManifest::parse_detailed(source).map_err(anyhow::Error::new)?;

    let backend = manifest.backend.as_ref().expect("backend manifest validated");
    let entry = backend.entry_point.trim();
    let entry_path = root.join(entry);
    if !entry_path.is_file() {
        bail!("backend entry point is missing: {}", entry_path.display());
    }

    Ok(ValidatedPackage { manifest })
}

fn assemble(source: &Path, destination: &Path, manifest: &PluginManifest) -> Result<()> {
    if destination.exists() { fs::remove_dir_all(destination)?; }
    fs::create_dir_all(destination)?;

    let mut package_manifest = serde_json::to_value(manifest)?;
    if let Some(backend) = package_manifest.get_mut("backend").and_then(Value::as_object_mut) {
        backend.remove("descriptor");
    }
    let mut encoded = serde_json::to_string_pretty(&package_manifest)?;
    encoded.push('\n');
    fs::write(destination.join("manifest.json"), encoded)?;

    let backend = manifest.backend.as_ref().expect("backend manifest validated");
    copy_artifact(source, destination, &backend.entry_point)?;
    copy_artifact(source, destination, "backend/descriptor.json")?;
    copy_development_seed_resources(source, destination)?;
    Ok(())
}

fn copy_artifact(source: &Path, destination: &Path, relative: &str) -> Result<()> {
    let from = source.join(relative);
    let to = destination.join(relative);
    if let Some(parent) = to.parent() { fs::create_dir_all(parent)?; }
    fs::copy(&from, &to).with_context(|| {
        format!("failed to copy package artifact {} -> {}", from.display(), to.display())
    })?;
    Ok(())
}

fn copy_development_seed_resources(source: &Path, destination: &Path) -> Result<()> {
    let seed_root = source.join("backend/seeds");
    if !seed_root.exists() {
        return Ok(());
    }
    if !seed_root.is_dir() {
        bail!("backend/seeds must be a directory: {}", seed_root.display());
    }
    let development = seed_root.join("development.yaml");
    if !development.is_file() {
        bail!(
            "backend/seeds exists but development.yaml is missing: {}",
            development.display()
        );
    }
    copy_regular_tree(&seed_root, &destination.join("backend/seeds"))
}

fn copy_regular_tree(source: &Path, destination: &Path) -> Result<()> {
    fs::create_dir_all(destination)?;
    for entry in fs::read_dir(source)
        .with_context(|| format!("failed to read {}", source.display()))?
    {
        let entry = entry?;
        let from = entry.path();
        let metadata = fs::symlink_metadata(&from)?;
        if metadata.file_type().is_symlink() {
            bail!(
                "plugin package resources may not contain symlinks: {}",
                from.display()
            );
        }
        let to = destination.join(entry.file_name());
        if metadata.is_dir() {
            copy_regular_tree(&from, &to)?;
        } else if metadata.is_file() {
            fs::copy(&from, &to).with_context(|| {
                format!("failed to copy package resource {} -> {}", from.display(), to.display())
            })?;
        } else {
            bail!("unsupported package resource: {}", from.display());
        }
    }
    Ok(())
}
