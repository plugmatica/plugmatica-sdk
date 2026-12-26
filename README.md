# Plugmatica SDK

The TypeScript and Rust SDKs for developing Plugmatica plugins. This repository
owns the public runtime contracts, plugin compiler and CLI, guest SDK, testing
helpers and twelve canonical starter examples.

The platform runtime and the standalone [Plugmatica UI libraries](https://github.com/plugmatica/plugmatica-ui)
are maintained separately. SDK contributors do not need either source checkout
or a running Plugmatica installation for ordinary builds and unit tests.

## Release status

The initial SDK release is version `0.1.0`. TypeScript packages use npm's
`beta` distribution tag; Rust crates use their declared crate versions.
Installation examples target the public registry releases. Before a version is
published, use the source development instructions instead. The UI dependencies
resolve independently from npm. See [RELEASING.md](RELEASING.md)
for the SDK release contract.

## TypeScript packages

| Package                                                                    | Purpose                                                                                      |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@plugmatica/core-sdk`](frontend/packages/core-sdk/README.md)             | Public runtime protocol, DTOs and shared contracts.                                          |
| [`@plugmatica/plugin-sdk`](frontend/packages/plugin-sdk/README.md)         | Runtime context, scoped API access, navigation and extension execution for frontend plugins. |
| [`@plugmatica/plugin-build`](frontend/packages/plugin-build/README.md)     | Plugin compiler, CLI, starter creation, validation and Vite integration.                     |
| [`@plugmatica/plugin-query`](frontend/packages/plugin-query/README.md)     | Optional TanStack Query integration.                                                         |
| [`@plugmatica/plugin-testing`](frontend/packages/plugin-testing/README.md) | Black-box plugin testing helpers.                                                            |
| [`@plugmatica/blocks`](frontend/packages/blocks/README.md)                 | Props-first UI compositions and resource/editor lifecycle helpers.                           |

## Rust crates and tools

| Crate                                                                      | Purpose                                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`plugmatica-protocol`](backend/rust/crates/plugin-protocol/README.md)     | Backend wire types and protocol contracts.                                          |
| [`plugmatica-manifest`](backend/rust/crates/plugin-manifest/README.md)     | Canonical plugin manifest models, diagnostics and validation for hosts and tooling. |
| [`plugmatica-sdk`](backend/rust/crates/plugin-sdk/README.md)               | Rust SDK for backend plugins compiled to WASM.                                      |
| [`plugmatica-sdk-macros`](backend/rust/crates/plugin-sdk-macros/README.md) | Procedural macros for backend plugin development.                                   |
| [`plugmatica-testing`](backend/rust/crates/plugin-sdk-tests/README.md)     | Native plugin testing helpers and fixtures.                                         |
| [`plugmatica-describe`](backend/rust/tools/plugin-describe/README.md)      | WASM descriptor generation and schema-upgrade validation.                           |

Published Rust crates use the `plugmatica-<responsibility>` naming convention.
The `plugmatica-describe` crate installs the `plugmatica-plugin-describe`
executable used by Plugin Build.

The six crates above are intended for registry publication. The manifest crate
is a host/tooling library, not a required guest SDK dependency. The repository
also owns the [contract validator](backend/rust/tools/plugin-contract/README.md) and
[plugin packager](backend/rust/tools/plugin-package/README.md), which are not
currently designated for crates.io publication.

## Getting started with plugins

See the [canonical starters](examples/README.md) for frontend, backend,
full-stack and localization/resource examples. The package guides explain
installation, public entrypoints and runtime requirements. The plugin-build
package provides the `plugmatica` CLI and projects these same starters into
portable templates. Source development commands below are for contributors to
this repository, not requirements imposed on every plugin author.

## TypeScript development

Use Node 22.18+ (22.x) or 24+, and pnpm 10.33.0 on Linux, macOS or Windows.
Cross-repository UI libraries are ordinary npm dependencies; no other checkout is required.
Install the committed lock and run the native package commands from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```

`pnpm verify` is an optional shortcut for these three build/typecheck/test commands;
it is not full release qualification. Use the reviewed lockfile; do not regenerate
it to repair a frozen-install failure. No local tarball, sibling source alias or
external browser harness is required. The CI workflows are configured for native builds, type checks and
tests on Linux, macOS and Windows, and checks protocol, starters, API compatibility,
dependency identity, package contents and security separately on Linux.
See [RELEASING.md](RELEASING.md) for the release checks. No internal staff tools
or Bash are needed for normal frontend development.

## Rust development

Install Rust using rustup. `rust-toolchain.toml` pins Rust 1.100.1 and the two WASM
targets. The native descriptor tool uses Wasmtime 51 and targets Rust 1.100
or newer; the guest library crates retain their own Rust requirements. The crate
workspace and the three tool workspaces have their own Cargo locks. From the
repository root:

```sh
cd backend/rust
cargo build --locked
cargo test --locked --workspace
```

For the standalone tools, use Cargo with their individual manifests (paths below
are relative to `backend/rust`):

```sh
cargo build --locked --manifest-path tools/plugin-contract/Cargo.toml
cargo build --locked --manifest-path tools/plugin-package/Cargo.toml
cargo test --locked --manifest-path tools/plugin-describe/Cargo.toml
```

These commands use native Cargo without platform-specific shell wrappers. Rust-only
contributors do not need Node.js, pnpm, Bash or UI libraries. The public CI also
checks the WASM/WASI builds and protocol/API contracts on Linux; full release
qualification is separate from ordinary Cargo development.

## Protocol and starters

The canonical metadata is `backend/rust/crates/plugin-manifest/protocol-metadata.json`. The producer is `backend/rust/scripts/export-protocol-artifact.mjs`. Core TypeScript generation uses this same metadata (`pnpm protocol:generate` and `pnpm protocol:check`). Exported release provenance must refer to the actual committed producer and metadata.

`pnpm examples:starters:templates:generate` projects the examples into the CLI's shipped templates. `pnpm examples:starters:templates:check` verifies their freshness. See [examples](examples/README.md).

## Documentation and licenses

See the [plugin development documentation](https://plugmatica.com/plugmatica/plugin-development/)
and the package and crate guides above. See [CONTRIBUTING.md](CONTRIBUTING.md) for
contributing, [SECURITY.md](SECURITY.md) for private vulnerability reporting and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for participation guidelines.

The TypeScript tooling and libraries use [MIT](LICENSE-MIT), and the Rust
crates use [Apache-2.0](LICENSE-APACHE). Plugin Build also distributes
Apache-2.0 backend starter source; its npm distribution therefore declares
`MIT AND Apache-2.0`. See [LICENSE](LICENSE) for the scope of each licence,
including examples, templates and documentation.
