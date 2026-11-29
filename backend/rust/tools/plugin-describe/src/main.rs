use anyhow::{anyhow, bail, Context, Result};
use plugmatica_protocol::{reserved_managed_column_for_field, PluginBackendDescriptor, MAX_BACKEND_DESCRIPTOR_BYTES};
use std::env;
use std::fmt::Display;
use std::fs;
use std::path::{Path, PathBuf};
use wasmtime::{Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

const MAX_INSPECT_MEMORY_BYTES: usize = 64 * 1024 * 1024;
const INSPECT_FUEL: u64 = 20_000_000;


const USAGE: &str =
    "usage: plugmatica-plugin-describe <plugin.wasm> <descriptor.json> [--previous <descriptor.json>]";

struct InspectState {
    limits: StoreLimits,
}

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1).peekable();

    if let Some(argument) = args.peek() {
        if argument == "--help" || argument == "-h" {
            println!("{USAGE}");
            return Ok(());
        }
        if argument == "--version" || argument == "-V" {
            println!("plugmatica-plugin-describe {}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
    }

    let wasm_path = args.next().map(PathBuf::from).context(USAGE)?;

    let output_path = args.next().map(PathBuf::from).context(USAGE)?;

    let mut previous_path = None;
    while let Some(argument) = args.next() {
        if argument == "--previous" {
            if previous_path.is_some() {
                bail!("--previous may only be supplied once\n{USAGE}");
            }
            previous_path = Some(
                args.next()
                    .map(PathBuf::from)
                    .context("--previous requires a descriptor path")?,
            );
        } else {
            bail!(
                "unexpected argument '{}'\n{USAGE}",
                argument.to_string_lossy()
            );
        }
    }
    let descriptor = inspect(&wasm_path)?;

    validate_descriptor(&descriptor)?;
    // Normal incremental builds already have the previous descriptor at the
    // output path. Use it automatically so a developer gets rename/removal
    // feedback without maintaining a separate schema file or lock ledger.
    let comparison_path = previous_path
        .as_deref()
        .or_else(|| output_path.exists().then_some(output_path.as_path()));
    if let Some(previous_path) = comparison_path {
        let previous = read_descriptor(previous_path)?;
        validate_descriptor(&previous).with_context(|| {
            format!("previous descriptor {} is invalid", previous_path.display())
        })?;
        validate_upgrade(&previous, &descriptor)?;
    }

    write_json_atomically(&output_path, &descriptor)?;

    println!(
        "wrote Plugmatica backend descriptor: {}",
        output_path.display(),
    );

    Ok(())
}

fn inspect(wasm_path: &Path) -> Result<PluginBackendDescriptor> {
    let mut config = Config::new();

    config.consume_fuel(true);

    let engine = wasmtime_result(Engine::new(&config), "failed to initialize Wasmtime")?;

    let module = wasmtime_result(
        Module::from_file(&engine, wasm_path),
        format!("failed to compile {}", wasm_path.display(),),
    )?;

    let mut linker = Linker::<InspectState>::new(&engine);

    /*
     * `plugin_describe` must only build and return static registry metadata.
     *
     * Runtime host services are intentionally unavailable while descriptors
     * are being inspected.
     *
     * Unknown function imports are replaced with traps so normal plugin
     * imports do not prevent the module from being instantiated. If
     * `plugin_describe` accidentally calls one of those imports, inspection
     * fails immediately.
     */
    wasmtime_result(
        linker.define_unknown_imports_as_traps(&module),
        "failed to stub plugin host imports",
    )?;

    let mut store = Store::new(
        &engine,
        InspectState {
            limits: StoreLimitsBuilder::new()
                .memory_size(MAX_INSPECT_MEMORY_BYTES)
                .instances(1)
                .build(),
        },
    );

    store.limiter(|state| &mut state.limits);

    wasmtime_result(
        store.set_fuel(INSPECT_FUEL),
        "failed to configure inspection fuel",
    )?;

    let instance = wasmtime_result(
        linker.instantiate(&mut store, &module),
        "failed to instantiate plugin for descriptor inspection",
    )?;

    let describe = wasmtime_result(
        instance.get_typed_func::<(), i64>(&mut store, "plugin_describe"),
        "plugin does not export plugin_describe() -> i64",
    )?;

    let packed = wasmtime_result(describe.call(&mut store, ()), "plugin_describe trapped")?;

    let (ptr, len) = unpack_ptr_len(packed)?;

    if len > MAX_BACKEND_DESCRIPTOR_BYTES {
        bail!(
            "plugin descriptor is {} bytes; maximum is {} bytes",
            len,
            MAX_BACKEND_DESCRIPTOR_BYTES,
        );
    }

    let memory = instance
        .get_memory(&mut store, "memory")
        .context("plugin does not export linear memory as 'memory'")?;

    let mut bytes = vec![0_u8; len];

    memory
        .read(&store, ptr, &mut bytes)
        .context("plugin_describe returned an invalid memory range")?;

    let dealloc = wasmtime_result(
        instance.get_typed_func::<(i32, i32), ()>(&mut store, "plugin_dealloc"),
        "plugin does not export plugin_dealloc(i32, i32)",
    )?;

    wasmtime_result(
        dealloc.call(&mut store, (ptr as i32, len as i32)),
        "plugin_dealloc trapped while releasing descriptor",
    )?;

    serde_json::from_slice(&bytes).context("plugin_describe did not return valid descriptor JSON")
}

fn unpack_ptr_len(packed: i64) -> Result<(usize, usize)> {
    /*
     * ABI:
     *
     * upper 32 bits = guest linear-memory pointer
     * lower 32 bits = response byte length
     */
    let packed = packed as u64;

    let ptr = (packed >> 32) as u32;

    let len = (packed & 0xffff_ffff) as u32;

    if ptr == 0 || len == 0 {
        bail!("plugin_describe returned an empty pointer/length result");
    }

    Ok((ptr as usize, len as usize))
}

fn read_descriptor(path: &Path) -> Result<PluginBackendDescriptor> {
    let bytes = fs::read(path)
        .with_context(|| format!("failed to read previous descriptor {}", path.display()))?;
    serde_json::from_slice(&bytes)
        .with_context(|| format!("previous descriptor {} is invalid", path.display()))
}

fn validate_upgrade(
    previous: &PluginBackendDescriptor,
    candidate: &PluginBackendDescriptor,
) -> Result<()> {
    let errors = candidate.upgrade_errors_from(previous);
    if !errors.is_empty() {
        bail!(
            "plugin backend upgrade is unsafe:\n- {}",
            errors.join("\n- "),
        );
    }
    Ok(())
}

fn validate_descriptor(descriptor: &PluginBackendDescriptor) -> Result<()> {
    let mut errors = descriptor.current_contract_errors();
    errors.extend(reserved_managed_field_errors(descriptor));
    if !errors.is_empty() {
        bail!(
            "plugin backend descriptor is invalid:\n- {}",
            errors.join("\n- "),
        );
    }
    Ok(())
}

fn reserved_managed_field_errors(descriptor: &PluginBackendDescriptor) -> Vec<String> {
    let mut errors = Vec::new();

    for entity in &descriptor.entities {
        for field in &entity.fields {
            if let Some(column) = reserved_managed_column_for_field(&field.name) {
                errors.push(format!(
                    "backend entity '{}' field '{}' maps to reserved host managed-storage column '{}'; choose a plugin-owned field name",
                    entity.key, field.name, column,
                ));
            }
        }
    }

    for augmentation in &descriptor.entity_augmentations {
        for field in &augmentation.fields {
            if let Some(column) = reserved_managed_column_for_field(&field.name) {
                errors.push(format!(
                    "backend entity augmentation '{}' field '{}' maps to reserved host managed-storage column '{}'; choose a plugin-owned field name",
                    augmentation.key, field.name, column,
                ));
            }
        }
    }

    errors
}

fn write_json_atomically(path: &Path, descriptor: &PluginBackendDescriptor) -> Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));

    fs::create_dir_all(parent)
        .with_context(|| format!("failed to create {}", parent.display(),))?;

    let bytes =
        serde_json::to_vec_pretty(descriptor).context("failed to encode descriptor JSON")?;

    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("descriptor.json");

    let temporary = parent.join(format!(".{file_name}.{}.tmp", std::process::id(),));

    fs::write(&temporary, bytes)
        .with_context(|| format!("failed to write {}", temporary.display(),))?;

    /*
     * On platforms where rename cannot replace the destination,
     * remove it first.
     *
     * Descriptor generation is build tooling, so a stale/missing descriptor
     * during this very short replacement window is acceptable.
     */
    if path.exists() {
        fs::remove_file(path).with_context(|| format!("failed to replace {}", path.display(),))?;
    }

    fs::rename(&temporary, path).with_context(|| {
        format!(
            "failed to move {} to {}",
            temporary.display(),
            path.display(),
        )
    })?;

    Ok(())
}

/// Convert a Wasmtime result into this tool's `anyhow::Result`.
///
/// Wasmtime uses its own universal `wasmtime::Error` type and its own
/// `Context` extension trait. Keeping the conversion explicit here avoids
/// mixing `anyhow::Context` and `wasmtime::error::Context` throughout the
/// descriptor tool.
fn wasmtime_result<T>(
    result: std::result::Result<T, wasmtime::Error>,
    context: impl Display,
) -> Result<T> {
    result.map_err(|error| anyhow!("{context}: {error:#}"))
}

#[cfg(test)]
mod tests {
    use super::{inspect, validate_descriptor};
    use plugmatica_protocol::{
        managed_storage_identifier, reserved_managed_column_for_field,
        PLUGIN_DESCRIPTOR_VERSION, PLUGIN_HOST_CALL_ABI_VERSION,
        PLUGIN_INVOCATION_ABI_VERSION, PLUGIN_PROTOCOL_VERSION,
    };
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };

    // Exercise the actual native Wasmtime engine, not just descriptor validation.
    struct WasmFixture(PathBuf);

    impl WasmFixture {
        fn new(wat: &str) -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let dir = loop {
                let id = NEXT.fetch_add(1, Ordering::Relaxed);
                let candidate = std::env::temp_dir().join(format!(
                    "plugmatica-descriptor-test-{}-{id}", std::process::id()
                ));
                match fs::create_dir(&candidate) {
                    Ok(()) => break candidate,
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create descriptor fixture: {error}"),
                }
            };
            let fixture = Self(dir);
            fs::write(fixture.0.join("guest.wat"), wat).expect("write descriptor fixture");
            fixture
        }

        fn path(&self) -> PathBuf {
            self.0.join("guest.wat")
        }
    }

    impl Drop for WasmFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn inspects_a_static_guest_descriptor_with_unavailable_host_imports() {
        let descriptor = serde_json::json!({
            "descriptorVersion": PLUGIN_DESCRIPTOR_VERSION,
            "invocationAbiVersion": PLUGIN_INVOCATION_ABI_VERSION,
            "hostCallAbiVersion": PLUGIN_HOST_CALL_ABI_VERSION,
            "protocolVersion": PLUGIN_PROTOCOL_VERSION,
            "entities": [], "entityAugmentations": [], "routes": [],
            "commands": [], "queries": [], "providerPoints": [],
            "providerContributions": [], "events": [], "subscriptions": [],
            "operationHooks": [], "jobs": [], "customOperations": [],
            "connectionTypes": [], "configurationVariables": [],
            "workflowNodes": [], "validationErrors": []
        });
        let bytes = serde_json::to_vec(&descriptor).unwrap();
        let data: String = bytes.iter().map(|byte| format!("\\{byte:02x}")).collect();
        let packed = (1_u64 << 32) | bytes.len() as u64;
        let fixture = WasmFixture::new(&format!(r#"(module
            (import "host" "unavailable" (func $host))
            (memory (export "memory") 1)
            (data (i32.const 1) "{data}")
            (func (export "plugin_describe") (result i64) i64.const {packed})
            (func (export "plugin_dealloc") (param i32 i32)))"#));
        let actual = inspect(&fixture.path()).expect("inspect static guest");
        validate_descriptor(&actual).expect("current descriptor contract");
        assert_eq!(serde_json::to_value(actual).unwrap(), descriptor);
    }

    #[test]
    fn rejects_descriptor_guest_that_calls_unavailable_host_service() {
        let fixture = WasmFixture::new(r#"(module
            (import "host" "unavailable" (func $host))
            (memory (export "memory") 1)
            (func (export "plugin_describe") (result i64)
                call $host
                i64.const 0)
            (func (export "plugin_dealloc") (param i32 i32)))"#);
        let error = inspect(&fixture.path()).expect_err("host service must trap");
        assert!(error.to_string().contains("plugin_describe trapped"), "{error:#}");
    }

    #[test]
    fn normalizes_managed_storage_field_names() {
        assert_eq!(managed_storage_identifier("createdBy"), "created_by");
        assert_eq!(managed_storage_identifier("CreatedBy"), "created_by");
        assert_eq!(managed_storage_identifier("schemaVersion"), "schema_version");
        assert_eq!(managed_storage_identifier("externalURLValue"), "external_url_value");
        assert_eq!(managed_storage_identifier("order-number"), "order_number");
        assert_eq!(managed_storage_identifier("  customer code  "), "customer_code");
    }

    #[test]
    fn detects_all_reserved_managed_columns_after_normalization() {
        for (logical, physical) in [
            ("scopeKind", "scope_kind"),
            ("scopeKey", "scope_key"),
            ("pid", "pid"),
            ("revision", "revision"),
            ("schemaVersion", "schema_version"),
            ("createdBy", "created_by"),
            ("updatedBy", "updated_by"),
        ] {
            assert_eq!(reserved_managed_column_for_field(logical), Some(physical));
        }

        assert_eq!(reserved_managed_column_for_field("uploadedBy"), None);
        assert_eq!(reserved_managed_column_for_field("customerCode"), None);
    }
}
