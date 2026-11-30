use plugmatica_manifest::{ManifestDiagnostic, PluginManifest};
use plugmatica_protocol::PluginBackendDescriptor;
use serde::Serialize;
use serde_json::Value;
use std::{env, fs, io::{self, Read}, path::Path};

const USAGE: &str = "usage:\n  plugin-contract validate-manifest <path|->\n  plugin-contract validate-descriptor <path|->\n  plugin-contract check-schema-evolution <previous-path> <current-path>";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ValidationOutput {
    valid: bool,
    diagnostics: Vec<DiagnosticOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticOutput {
    code: String,
    path: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<String>,
}

impl From<ManifestDiagnostic> for DiagnosticOutput {
    fn from(value: ManifestDiagnostic) -> Self {
        Self {
            code: value.code,
            path: value.path,
            message: value.message,
            hint: value.hint,
        }
    }
}

fn main() {
    if let Err(message) = run() {
        let output = ValidationOutput {
            valid: false,
            diagnostics: vec![DiagnosticOutput {
                code: "validator_input_error".to_string(),
                path: "$".to_string(),
                message,
                hint: None,
            }],
        };
        print_json(&output);
        std::process::exit(2);
    }
}

fn run() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let command = args.next().ok_or_else(|| USAGE.to_string())?;
    match command.as_str() {
        "validate-manifest" => {
            let path = args.next().ok_or_else(|| USAGE.to_string())?;
            ensure_no_extra(args)?;
            let value = read_json(&path)?;
            let output = match PluginManifest::parse_detailed(value) {
                Ok(_) => ValidationOutput { valid: true, diagnostics: Vec::new() },
                Err(error) => ValidationOutput {
                    valid: false,
                    diagnostics: error.diagnostics.into_iter().map(Into::into).collect(),
                },
            };
            print_json(&output);
        }
        "validate-descriptor" => {
            let path = args.next().ok_or_else(|| USAGE.to_string())?;
            ensure_no_extra(args)?;
            let descriptor: PluginBackendDescriptor = read_typed_json(&path)?;
            let diagnostics = descriptor
                .current_contract_errors()
                .into_iter()
                .map(|message| DiagnosticOutput {
                    code: "descriptor_validation_failed".to_string(),
                    path: "$".to_string(),
                    message,
                    hint: None,
                })
                .collect::<Vec<_>>();
            print_json(&ValidationOutput { valid: diagnostics.is_empty(), diagnostics });
        }
        "check-schema-evolution" => {
            let previous = args.next().ok_or_else(|| USAGE.to_string())?;
            let current = args.next().ok_or_else(|| USAGE.to_string())?;
            ensure_no_extra(args)?;
            let previous: PluginBackendDescriptor = read_typed_json(&previous)?;
            let current: PluginBackendDescriptor = read_typed_json(&current)?;

            let mut errors = current.current_contract_errors();
            errors.extend(previous.current_contract_errors());
            errors.extend(current.upgrade_errors_from(&previous));
            let diagnostics = errors
                .into_iter()
                .map(|message| DiagnosticOutput {
                    code: "schema_evolution_invalid".to_string(),
                    path: "$".to_string(),
                    message,
                    hint: None,
                })
                .collect::<Vec<_>>();
            print_json(&ValidationOutput { valid: diagnostics.is_empty(), diagnostics });
        }
        _ => return Err(USAGE.to_string()),
    }
    Ok(())
}

fn ensure_no_extra(mut args: impl Iterator<Item = String>) -> Result<(), String> {
    if args.next().is_some() { Err(USAGE.to_string()) } else { Ok(()) }
}

fn read_json(path: &str) -> Result<Value, String> {
    let bytes = read_input(path)?;
    serde_json::from_slice(&bytes).map_err(|error| format!("invalid JSON: {error}"))
}

fn read_typed_json<T: serde::de::DeserializeOwned>(path: &str) -> Result<T, String> {
    let bytes = read_input(path)?;
    serde_json::from_slice(&bytes).map_err(|error| format!("invalid JSON contract: {error}"))
}

fn read_input(path: &str) -> Result<Vec<u8>, String> {
    if path == "-" {
        let mut bytes = Vec::new();
        io::stdin().read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        return Ok(bytes);
    }
    fs::read(Path::new(path)).map_err(|error| format!("failed to read '{path}': {error}"))
}

fn print_json(value: &impl Serialize) {
    println!("{}", serde_json::to_string_pretty(value).expect("serialize validation output"));
}
