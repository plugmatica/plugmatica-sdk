# plugin-protocol

Public Rust protocol types shared between Plugmatica backend plugins and the Plugmatica runtime.

## Who should use it

Most backend plugin authors should depend on `plugin-sdk`, which re-exports the protocol types needed by normal plugin code. Install `plugin-protocol` directly when writing contract tooling, descriptor/schema tooling, or tests that intentionally operate on the portable wire/protocol model.

## Installation

```bash
cargo add plugin-protocol@0.1.0
```

## Requirements

- Rust 1.94 or newer.
- Edition 2021 compatible toolchain.
- No Plugmatica runtime implementation crate is required.

The optional `schema` feature enables `schemars` support for protocol schema generation.

## Quick start

```rust
use plugin_protocol::{
    PLUGIN_DESCRIPTOR_VERSION,
    PLUGIN_HOST_CALL_ABI_VERSION,
    PLUGIN_INVOCATION_ABI_VERSION,
    PLUGIN_PROTOCOL_VERSION,
};

assert_eq!(PLUGIN_PROTOCOL_VERSION, "1.0");
assert_eq!(PLUGIN_INVOCATION_ABI_VERSION, 1);
assert_eq!(PLUGIN_HOST_CALL_ABI_VERSION, 1);
assert_eq!(PLUGIN_DESCRIPTOR_VERSION, 1);
```

## Public entry points

The public entry point is the `plugin_protocol` crate root. It exports the current wire, ABI, backend descriptor, route, storage, workflow, HTTP and SFTP protocol contracts.

### Email delivery contract

The public `EmailDeliveryRequest`, `EmailDeliveryProviderResult` and `EMAIL_DELIVERY_*` identifiers live in `plugin_protocol::email_delivery` (re-exported at the crate root). Plugin authors can import them from `plugin-sdk` or its prelude. Independent SMTP, Resend and Zoho providers use these identical types and the same `plugmatica.email.delivery` 2.0.0 contract; the semantic Email plugin continues to own request normalization and dispatch. Provider-specific Connection rules and transport behavior stay inside each provider. No Email plugin implementation dependency is required.


Implementation-private runtime concerns are deliberately kept outside this crate.

## Beta stability

This crate is part of the Plugmatica public beta API. Breaking public-contract changes are deliberate, versioned and release-noted. Crate versioning is independent from the protocol constants exposed by the crate.

## Documentation

Backend plugin guide: https://plugmatica.com/plugmatica/plugin-development/backend/

Rust API documentation: https://docs.rs/plugin-protocol

## License

Apache-2.0.
