# plugin-manifest

Canonical Rust plugin package manifest model and validation contract. This SDK
source crate is consumed by the runtime and the contract/packaging tools. It is
**not** a published crates.io dependency or a plugin-author SDK entry point.
The Rust source owns the protocol metadata JSON; do not hand-edit that generated
projection. Manifest validation does not replace runtime authorization.

From the owning Rust workspace (integrated `oss/`, or SDK `backend/rust/`):

```bash
cargo test --locked -p plugin-manifest
cargo run --locked -p plugin-manifest --example export_protocol_metadata
```

The second command prints the canonical projection; the native freshness test
compares its values against the committed JSON. See the backend plugin guide
at https://plugmatica.com/plugmatica/plugin-development/backend/ for the public
plugin contract. Licence: Apache-2.0.
