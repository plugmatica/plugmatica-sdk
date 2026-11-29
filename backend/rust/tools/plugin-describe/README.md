# plugmatica-plugin-describe

Public descriptor generator for Plugmatica backend plugin WASM modules.

Most plugin developers do not call the binary directly. Install it once and
use `@plugmatica/plugin-build`:

```bash
cargo install --locked plugmatica-plugin-describe
plugmatica backend build
```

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
