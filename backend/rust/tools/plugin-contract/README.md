# plugin-contract

SDK-owned Rust validator CLI for plugin manifests, backend descriptors and schema
evolution. It is an unpublished tool, not a new public Rust API. The existing
manifest/protocol crates own the contract; the CLI emits structured JSON
validation results and is also built for WASI for Developer MCP consumption.

From this directory, using the pinned Rust toolchain:

```bash
cargo build --locked
cargo build --locked --release --target wasm32-wasip1
cargo run --locked -- validate-manifest /absolute/path/to/manifest.json
```

Other commands are `validate-descriptor <path|->` and
`check-schema-evolution <previous-path> <current-path>`. Inspect the `valid`
field and diagnostics; successful execution alone is not a validation result.
The validator does not authorize runtime operations. Keep the WASI artifact
and its source revision/digest under the existing release review process.
Licence: Apache-2.0.
