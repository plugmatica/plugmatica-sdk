# plugmatica-sdk

The supported Rust SDK for building Plugmatica backend plugin facets as portable WASM guests.

## Who should use it

Backend plugin authors should use this crate for plugin registration, managed entities, routes, host capabilities, settings, notifications, blobs, outbound HTTP/SFTP and workflow interactions. Plugin code should not depend on Loco, SeaORM or Plugmatica runtime implementation crates.

## Installation

```bash
cargo add plugmatica-sdk@0.1.0 serde_json@1
```

For a typical plugin test suite also add:

```bash
cargo add --dev plugmatica-testing@0.1.0 plugmatica-protocol@0.1.0
```

## Requirements

- Rust 1.94 or newer.
- `wasm32-unknown-unknown` for the production plugin guest build.
- Edition 2021 compatible toolchain.

A backend plugin crate normally uses both `cdylib` (WASM guest) and `rlib` (native test import) crate types.

## Quick start

Add the WASM target with `rustup target add wasm32-unknown-unknown` and configure
`[lib] crate-type = ["cdylib", "rlib"]` in your Cargo manifest.

```rust
use plugmatica_sdk::{plugin, Method, PluginContext, PluginRegistry, Request, Response, Result};

fn health(_ctx: PluginContext, _request: Request) -> Result<Response> {
    Response::ok().json(serde_json::json!({ "ok": true }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry.route(Method::Get, "/health", health);
}
```

For the complete checked example—including entities, native tests, WASM compilation and descriptor generation—follow the backend tutorial linked below.

## Public entry points

The supported public entry points are:

- the `plugmatica_sdk` crate root;
- `plugmatica_sdk::prelude` for convenient imports in plugin implementations.

The non-WASM `native_host` surface exists for SDK/testing infrastructure. `__private` and ABI internals are not plugin-author API even when technically visible for macro/runtime integration.

## Beta stability

This crate is part of the Plugmatica public beta API. Breaking public SDK changes are deliberate, versioned and release-noted. The current guest invocation, host-call and descriptor protocol versions are owned by the protocol contract rather than inferred from this crate's semver major.

## Documentation

Backend plugin guide and tutorial: https://plugmatica.com/plugmatica/plugin-development/backend/

Rust API documentation: https://docs.rs/plugmatica-sdk

## Counting and bounded entity scans (PDX-02)

`Repository::list` returns **one** host-bounded page, not a complete collection.
For exact counts use `Repository::count(EntityQuery::new())`, or
`Repository::group_counts(query, "indexedStringField")` for indexed, normal-
sensitivity string fields supported by the host. These use the existing
`EntityList` count/group contract; they do not sum arbitrary numeric fields.

For aggregates that require inspecting entities, use the canonical bounded
PID scan; apply the result **only after** checking completion:

```rust
use plugmatica_sdk::{EntityQuery, ScanBudget};

let mut total_value = 0.0;
let progress = repository.scan_pages(
    EntityQuery::new().limit(500),
    ScanBudget::new(50_000, 100), // maximum rows and host page calls
    |rows| {
        for row in rows {
            total_value += row.value.amount;
        }
        Ok(())
    },
)?;
progress.require_complete()?; // error with a resume cursor if incomplete
```

A scan is finite: the SDK never silently treats a partial aggregate as
complete. `ScanProgress::next_after_pid` is an explicit continuation; resume
with the same filters via `EntityQuery::after_pid` **and a persisted
accumulator/checkpoint**; a cursor alone does not reconstruct earlier totals.
Custom sorting and offsets
are not valid PID scans. A scan does **not** establish a database snapshot;
concurrent inserts, edits, or deletes may change the observed set. Callers
requiring snapshot or atomic reconciliation semantics need host guarantees.
Counting and grouping are owner-only extended reads enforced by the host.

`EntityQuery::limit` currently preserves the previously supported SDK
single-page clamp to a maximum of 500. Changing that documented public
behavior would affect external plugin callers relying on the clamp; any
breaking change must be deliberately reviewed, versioned and documented. A one-page `list` result is never evidence that
a collection is complete.

Use `Repository::collect_scanned(query, ScanBudget::new(max_rows, max_pages))`
when a caller needs an **entire** bounded array, applying any domain sort
only after the full read. It calls the same SDK PID scan and requires
completion before returning rows. For intended *recent/top N* reads where the
query field is indexed, use `EntityQuery::sort(field, descending).limit(N)`;
the SDK opts into the host's offset-paging mode for custom sorting. For
side-effecting jobs, preflight every required complete collection before any
updates, events or reconciliation.

## Durable runtime notifications

Backend plugins can raise durable in-app notifications through `PluginContext::notifications()`. Notification publication uses the existing host-object capability boundary; request only the operations the plugin needs:

```json
{
  "type": "object_write",
  "resource": "notifications",
  "operations": ["publish_self"]
}
```

```rust
use plugmatica_sdk::{NotificationInput, NotificationKind};

ctx.notifications().publish_self(NotificationInput {
    kind: NotificationKind::Success,
    title: "Import complete".into(),
    description: Some("42 records were imported".into()),
    action_label: Some("View import".into()),
    action_path: Some("/imports/42".into()),
    idempotency_key: Some("import-42".into()),
})?;
```

`publish_self` targets the current authenticated user. `publish_user` is a separate, stronger capability for targeting an explicit runtime user. Plugins cannot broadcast notifications to every runtime user. The runtime stamps the source plugin identity.

## License

Apache-2.0.

## Deleting matched entities without offset skips (PDX-02 Slice C)

When a caller must delete every matching entity, use the same SDK PID pager
rather than deleting rows while offset-paging. The canonical
`Repository::delete_scanned_pages(query, budget)` deletes the visited rows and
returns `ScanProgress`. If `complete` is false, persist `next_after_pid` in a
caller-owned checkpoint/job payload and resume using the **same filters** with
`EntityQuery::after_pid(cursor)`. Each invocation has a finite row and page
budget. Persist the checkpoint **atomically with committed deletes** where the
host supports it. A cursor is not a lock or snapshot: for writes occurring
behind the cursor, callers should verify remaining matches using `count` and
revisit from the beginning before declaring cleanup complete. Do not report a
partial result as a successful full purge or reconciliation. Authorization and
transaction boundaries still belong to the host and consuming plugin.
