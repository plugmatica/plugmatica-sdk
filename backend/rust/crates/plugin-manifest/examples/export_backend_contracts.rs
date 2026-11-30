use plugmatica_manifest::{PluginManifest, ProtocolMetadata};
use plugmatica_protocol::PluginBackendDescriptor;
use serde::Serialize;
use std::{env, fs, path::PathBuf};

fn write_json(path: PathBuf, value: &impl Serialize) -> Result<(), Box<dyn std::error::Error>> {
    let mut encoded = serde_json::to_string_pretty(value)?;
    encoded.push('\n');
    fs::write(path, encoded)?;
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let output = env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("usage: export_backend_contracts <output-directory>")?;
    fs::create_dir_all(&output)?;

    let metadata = ProtocolMetadata::current();
    let manifest_schema = schemars::schema_for!(PluginManifest);
    let descriptor_schema = schemars::schema_for!(PluginBackendDescriptor);

    write_json(output.join("protocol-metadata.json"), &metadata)?;
    write_json(output.join("manifest-schema.json"), &manifest_schema)?;
    write_json(
        output.join("backend-descriptor-schema.json"),
        &descriptor_schema,
    )?;

    Ok(())
}
