# Plugmatica verified starter examples

`examples/` is the canonical source for Plugmatica plugin starters. These fixtures stay repository-native so CI can compile and test them; the public CLI/docs/MCP projection will materialize portable copies that use published packages and crates.

Starters demonstrate **package/facet shapes**, not different plugin types. A Plugmatica plugin is one package with optional frontend, backend, localization/resource and extension/composition capabilities.

> `starter-registry.json` owns the stable starter IDs and metadata consumed by developer tooling. Do not add a separate hand-maintained starter catalogue elsewhere.

## Frontend

| Starter ID                | Canonical source                          | Facets   | What it demonstrates                                                                                    |
| ------------------------- | ----------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `frontend-minimal`        | `examples/frontend/minimal-plugin`        | frontend | Smallest frontend facet with a page, navigation, UI Kit and plugin-local i18n.                          |
| `frontend-entity`         | `examples/frontend/entity-plugin`         | frontend | Cancellation-aware entity listing with Blocks feedback, stable table identities and cursor navigation.  |
| `frontend-extension`      | `examples/frontend/extension-plugin`      | frontend | Self-contained UI contribution resolved through a versioned public capability.                          |
| `frontend-provider-event` | `examples/frontend/provider-event-plugin` | frontend | Self-contained provider and event-handler contributions resolved through versioned public capabilities. |

## Backend

| Starter ID             | Canonical source                       | Facets  | What it demonstrates                                                               |
| ---------------------- | -------------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `backend-minimal`      | `examples/backend/minimal-plugin`      | backend | Smallest Rust/WASM backend facet with the Plugmatica plugin entry point.           |
| `backend-entities`     | `examples/backend/entities-plugin`     | backend | Durable typed entities, entity augmentation, access policy and repository queries. |
| `backend-operations`   | `examples/backend/operations-plugin`   | backend | Routes, commands, queries, custom operations and access policies.                  |
| `backend-capabilities` | `examples/backend/capabilities-plugin` | backend | Host-mediated settings, secrets, blobs, outbound HTTP/SFTP, events and workflows.  |
| `backend-composition`  | `examples/backend/composition-plugin`  | backend | Events, hooks, providers, jobs and cross-plugin backend composition.               |

## Full stack

| Starter ID                 | Canonical source                           | Facets             | What it demonstrates                                                                                                    |
| -------------------------- | ------------------------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `full-stack-minimal`       | `examples/full-stack/minimal-plugin`       | frontend + backend | Frontend and backend facets delivered as one Plugmatica package and version.                                            |
| `full-stack-workflow-node` | `examples/full-stack/workflow-node-plugin` | frontend + backend | Independent Rust Workflow action with TypeScript-owned catalog, editor and canvas, using public field/mapping controls. |

## Localization/resources

| Starter ID           | Canonical source                   | Facets       | What it demonstrates                                                             |
| -------------------- | ---------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| `localization-fr-fr` | `examples/localization/fr-fr-pack` | localization | Resource-only localization package with no executable frontend or backend facet. |

## Source-of-truth rule

When a starter needs to change, update its canonical fixture under `examples/` first. Generated CLI templates, documentation examples and Developer MCP records must be projected from these fixtures and verified for drift; they must not become independent implementations.

Other application plugins are **not** the source for `plugmatica create --template` starters.

## Plugin independence in public starters

The standalone `backend-entities` starter uses only its own entity owner for typed references and augmentation. The `backend-composition` starter deliberately extends Customer through a **versioned runtime manifest dependency** and public text contracts; it does not import another plugin's package, generated types or source. Providers never enumerate their extenders. The source-less starter projector checks this boundary and rejects plugin-package references across npm dependency groups and source imports.

## Portable public projection

Repository fixtures use public npm ranges and SDK-local Cargo paths where that improves development fidelity. `examples/scripts/public-starter-projection.mjs` converts every registered starter into the source-less public form using versions owned by `examples/dependency-sources.json` and the current public package/crate manifests.

```bash
node examples/scripts/public-starter-projection.mjs --check
pnpm examples:starters:templates:generate
```

The projection check rejects `workspace:*`, local npm links, Plugmatica Cargo source paths and repository-only plugin build/tool commands. Docs and Developer MCP consume this same projection rather than rewriting examples independently.

Starter source uses the repository's [licensing scheme](../LICENSE); projected templates carry their applicable full licence texts in `LICENSE.txt`.
