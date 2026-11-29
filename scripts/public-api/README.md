# SDK public API compatibility

`node scripts/public-api/verify.mjs` compares six npm libraries and four Rust
library crates against `release/api-baseline.json`. The baseline records the reviewed standalone SDK contract. SDK source labels
are relative to this repository; upstream semantic-contracts labels use
`upstream/semantic-contracts/` and are not local filesystem dependencies.
The policy names SDK-owned entrypoints only.

Core re-exports the canonical semantic-contracts API. Its approved upstream
source records are preserved as a digest-checked snapshot in the SDK baseline;
source fingerprints cannot be reconstructed faithfully from emitted declarations.
The installed gate also requires the exact upstream version, a physical SDK
registry installation and the matching exported declaration symbol roster.
Runtime re-export identity is checked separately by `verify-identity.mjs`.
Upstream signature correctness remains owned by the upstream library's own API
gate; changing the upstream pin requires explicit review of this snapshot.

`--source-only` checks source signatures without inspecting installed upstream
declarations; it still requires the locked SDK TypeScript installation.
`--rust-only` does not load TypeScript or require UI. Both frontend modes
resolve TypeScript exclusively from SDK `node_modules`, at the exact version
declared by the root manifest. There is no global compiler fallback.
