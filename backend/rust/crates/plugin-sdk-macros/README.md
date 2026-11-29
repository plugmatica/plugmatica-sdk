# plugin-sdk-macros

Procedural macros used by the public Plugmatica backend plugin SDK.

## Who should use it

Backend plugin authors should normally install `plugin-sdk`, which re-exports the supported macros. Depend on `plugin-sdk-macros` directly only when building SDK-adjacent tooling or when a direct proc-macro dependency is specifically required.

## Installation

```bash
cargo add plugin-sdk-macros@0.1.0
```

Normal plugin projects should instead use:

```bash
cargo add plugin-sdk@0.1.0
```

## Requirements

- Rust 1.94 or newer.
- Edition 2021 compatible toolchain.
- Macro expansions target the public `plugin-sdk` contracts; direct consumers therefore normally use the matching `plugin-sdk` release as well.

## Quick start

The macros are normally imported through `plugin-sdk`:

```rust
use plugin_sdk::{plugin, PluginRegistry};

#[plugin]
pub fn register_plugin(_registry: &mut PluginRegistry) {}
```

`#[plugin]` exports the WASM plugin ABI entry points while keeping the registration function usable by native tests.

## Public entry points

The `plugin_sdk_macros` crate root exports the `plugin` attribute macro and the `PluginEntity` derive macro. Other implementation details are not public API.

## Beta stability

This crate is part of the Plugmatica public beta API. Macro syntax and generated public contracts follow the same deliberate, versioned and release-noted breaking-change policy as `plugin-sdk`.

## Documentation

Backend plugin guide: https://plugmatica.com/plugmatica/plugin-development/backend/

Rust API documentation: https://docs.rs/plugin-sdk-macros

## License

Apache-2.0.
