use plugmatica_manifest::ProtocolMetadata;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!(
        "{}",
        serde_json::to_string_pretty(&ProtocolMetadata::current())?
    );
    Ok(())
}
