# Backend focused examples

The backend fixtures in this directory are canonical starter sources registered in [`../starter-registry.json`](../starter-registry.json). The generated catalogue in [`../README.md`](../README.md) owns the complete starter list; do not maintain a second list here.

These fixtures intentionally use repository-native Cargo path dependencies so they can compile against the exact SDK sources under test. The public-template projection replaces those paths with published crate versions before a starter is exposed through CLI, docs or MCP.

## Self-contained versus intentionally extending starters

`backend-entities` is fully standalone: its `Customer.parent` typed `EntityRef`
and its `customer.analytics` augmentation both point to its **own**
`plugmatica.example-entities:customer` entity. It has no foreign plugin
dependency. Installing the template must not require `plugmatica.customer`.

`backend-composition` deliberately illustrates an **extender** of Customer.
Its source uses only published, string-identified Customer query, event, entity
operation and provider contracts; the versioned **runtime** dependency on
`plugmatica.customer` is in `manifest.source.json`. That dependency is never an
npm/Cargo/workspace source import or a reason to change Customer. The provider
must be installed with a compatible version for the required direct targets.

The public starter projection validates this boundary for all twelve starters
before shipping generated templates; change authored `examples/` sources and
regenerate templates rather than editing packaged template files directly.
