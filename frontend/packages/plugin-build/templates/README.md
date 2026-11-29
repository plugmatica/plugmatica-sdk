# Plugmatica packaged starters

> GENERATED. Do not edit this directory by hand.

These files are the portable/public projection of the canonical examples under `examples/`.
They are packaged with `@plugmatica/plugin-build` and materialized by `plugmatica create --template <id>`.
Each starter includes its source licence notices in `LICENSE.txt`.

Regenerate from the repository root:

```bash
pnpm examples:starters:templates:generate
```

Canonical starter IDs:

- `frontend-minimal` — Smallest frontend facet with a page, navigation, UI Kit and plugin-local i18n.
- `frontend-entity` — Cancellation-aware entity listing with Blocks feedback, stable table identities and cursor navigation.
- `frontend-extension` — Self-contained UI contribution resolved through a versioned public capability.
- `frontend-provider-event` — Self-contained provider and event-handler contributions resolved through versioned public capabilities.
- `backend-minimal` — Smallest Rust/WASM backend facet with the Plugmatica plugin entry point.
- `backend-entities` — Durable typed entities, entity augmentation, access policy and repository queries.
- `backend-operations` — Routes, commands, queries, custom operations and access policies.
- `backend-capabilities` — Host-mediated settings, secrets, blobs, outbound HTTP/SFTP, events and workflows.
- `backend-composition` — Events, hooks, providers, jobs and cross-plugin backend composition.
- `full-stack-minimal` — Frontend and backend facets delivered as one Plugmatica package and version.
- `full-stack-workflow-node` — Independent Rust Workflow action with TypeScript-owned catalog, editor and canvas, using public field/mapping controls.
- `localization-fr-fr` — Resource-only localization package with no executable frontend or backend facet.

