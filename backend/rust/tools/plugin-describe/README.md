# plugmatica-describe

Public descriptor generator for Plugmatica backend plugin WASM modules.

This native host tool uses Wasmtime 51 and targets Rust 1.100 or newer.
The repository pins Rust 1.100.1; guest library crates retain their separate
Rust requirements.

Most plugin developers do not call the binary directly. Install it once and
use `@plugmatica/plugin-build`:

```bash
cargo install --locked --version 0.1.0 plugmatica-describe
# From a plugin project with Plugin Build installed:
pnpm exec plugmatica backend build
```

The crate installs the `plugmatica-plugin-describe` executable.
Direct usage is supported for custom build systems:

```bash
plugmatica-plugin-describe backend/plugin.wasm backend/descriptor.json
plugmatica-plugin-describe backend/plugin.wasm backend/descriptor.json \
  --previous previous-descriptor.json
```

The inspector executes only the static `plugin_describe` export with host
imports replaced by traps. It validates the current descriptor contract,
managed-storage reserved fields, and schema-upgrade safety before replacing the
output file.

## Documentation and license

Rust API documentation: https://docs.rs/plugmatica-describe

Apache-2.0.
