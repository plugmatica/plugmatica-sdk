# plugmatica-manifest

Canonical Rust plugin package manifest model and validation contract for hosts
and package tooling. Ordinary guest plugins use `plugmatica-sdk` instead.
This crate shares the published `plugmatica-protocol` types; it does not depend
on the runtime or perform runtime authorization.

```toml
[dependencies]
plugmatica-manifest = "=0.1.0"
plugmatica-protocol = "=0.1.0"
```

Use `plugmatica_manifest::PluginManifest::parse_detailed` to deserialize and
validate manifest JSON and obtain structured diagnostics. The optional `schema`
feature enables Schemars schema generation for manifest and protocol types.

From the SDK Rust workspace (`backend/rust/`):

```bash
cargo test --locked -p plugmatica-manifest --all-features
cargo run --locked -p plugmatica-manifest --example export_protocol_metadata
```

The Rust source owns the canonical protocol metadata JSON; do not hand-edit
that generated projection. The native freshness test compares its values
against the committed JSON. See the backend plugin guide at
https://plugmatica.com/plugmatica/plugin-development/backend/ and the Rust API
reference at https://docs.rs/plugmatica-manifest. Licence: Apache-2.0.
