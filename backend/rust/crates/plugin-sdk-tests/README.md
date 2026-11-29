# plugmatica-testing

Testing helpers and deterministic in-memory host fixtures for backend plugins built with the Plugmatica Rust SDK.

## Who should use it

Use this crate in backend plugin test suites to exercise plugin registration and guest-side host calls without depending on Plugmatica runtime implementation crates or starting the full runtime.

## Installation

```bash
cargo add --dev plugmatica-testing@0.1.0
```

A normal test crate also depends on the matching public SDK:

```bash
cargo add plugmatica-sdk@0.1.0
```

## Requirements

- Rust 1.94 or newer.
- Edition 2021 compatible toolchain.
- `plugmatica-sdk 0.1.0` for the plugin implementation under test.

The test harness runs natively; a WASM target is not required for these tests themselves.

## Quick start

```rust
use plugmatica_sdk::{plugin, PluginRegistry};
use plugmatica_testing::{assert_descriptor_valid, registry_from};

#[plugin]
pub fn register_plugin(_registry: &mut PluginRegistry) {}

#[test]
fn descriptor_is_valid() {
    let registry = registry_from(register_plugin);
    assert_descriptor_valid(&registry);
}
```

`descriptor_from(register_plugin)` returns the same registration metadata without requiring a new production `descriptor()` wrapper. Existing public plugin `descriptor()` exports are preserved pending explicit compatibility/removal approval; new native tests do not need to call them. `assert_entity_operation_policy` checks effective standard-operation metadata, including inherited policies.

`TestRuntime` is available when tests need deterministic entities, settings, blobs, workflows, outbound HTTP/SFTP, logs, jobs or events rather than descriptor validation alone. `invoke_as_actor` supplies a guest or user actor for testing **guest handler checks**; it does not enforce the host's route, command or entity authorization. Test those policies against an installed runtime as a separate acceptance step.

## Public entry points

The public entry point is the `plugmatica_testing` crate root. Supported helpers include `TestRuntime`, descriptor assertions, deterministic registration helpers and JSON test utilities exported there.

## Beta stability

This crate is part of the Plugmatica public beta testing API. Breaking helper changes are deliberate, versioned and release-noted. Tests should validate plugin-visible behaviour rather than host implementation details.

## Documentation

Backend plugin guide and testing tutorial: https://plugmatica.com/plugmatica/plugin-development/backend/

Rust API documentation: https://docs.rs/plugmatica-testing

## License

Apache-2.0.
