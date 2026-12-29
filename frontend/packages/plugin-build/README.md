# @plugmatica/plugin-build

Build-time tooling for independently developed Plugmatica plugins: verified starter creation, manifest/compiler validation, frontend and backend build orchestration, package assembly/install, i18n checks, typed extension targets, and the supported Vite/Module Federation integration.

## Who should use it

Every generated Plugmatica starter uses this package for the public plugin lifecycle. Frontend facets additionally use its Vite integration rather than configuring Module Federation and Plugmatica compiler rules independently.

## Installation

```bash
pnpm add -D @plugmatica/plugin-build@beta vite@^8.0.12
```

## Requirements

Runtime/tooling requirements:

- Node.js 22.18+ (22.x) or 24+ for the supported toolchain.
- peer `vite ^8.0.12`.
- a Plugmatica plugin root containing `manifest.source.json`.
- Module Federation Vite integration is provided by `@module-federation/vite ^1.26.3`.

For independently installed plugin projects, keep the Module Federation declaration
tooling on patched dependencies: `ws` 8.23.0 or later within 8.x, `adm-zip` 0.6.1 or later and `undici` 7.30.4 or
later within the 7.x series. Check the actual consumer lockfile with your package
manager. SDK source-workspace overrides do not carry over to installed packages.
If the resolved Module Federation declaration tooling still pins Undici 7.30.1,
pnpm consumers can place this narrowly scoped override in their own root
`pnpm-workspace.yaml`:

```yaml
overrides:
  "@module-federation/dts-plugin@2.9.7>undici": "7.30.4"
```

Reinstall and audit the resulting lockfile. Remove the override after upstream
adopts the fix. Other package managers support equivalent root overrides.

## Quick start

A plugin with a frontend facet should use the supported preset:

```ts
// frontend/vite.config.ts
import { definePlugmaticaPluginConfig } from "@plugmatica/plugin-build/vite";

export default definePlugmaticaPluginConfig();
```

The preset reads `manifest.source.json`, derives the federation producer/exposes, owns shared-singleton compatibility and emits `remoteEntry.js`. Conventional `./CustomerPage` exposes resolve to `frontend/src/CustomerPage.tsx` or the corresponding TS/JS/index module.

The remote consumes `@plugmatica/data-viz` from the runtime host share scope, without a local renderer fallback. Keep Data Viz installed for authoring and type checking; the host supplies the compatible runtime singleton and its private ECharts engine. Direct ECharts and private Data Viz imports remain unsupported.

Use the `plugmatica` CLI for normal workflows. Raw Vite/Module Federation configuration is an advanced escape hatch rather than the supported default path.

The CLI parser, `--help`, public website reference and MCP command reference are generated from one canonical command specification, so option names/defaults are not maintained independently. The generated website reference is `/sdk/reference/cli`.

### Workflow node frontend compilation

The public `defineWorkflowNode({...})` SDK helper lets one exposed module declare any combination of `catalog`, `editor`/`loadEditor`, and `presentation`/`loadPresentation` facets. The TypeScript compiler discovers the **literal** node definition without evaluating plugin code, generating ordinary `workflow.node@^1.1.0` capability contributions for the declared facets. No private Workflow plugin dependency or second runtime registry is needed.

The source manifest still declares each `module` in `frontend.exposes`. Frontend Workflow nodes are **optional** but must correspond to an executable `nodeType` owned by the same plugin in its compiled Rust `backend/descriptor.json` when present. The build fails on unknown/foreign actions, incompatible `contractVersion`, disallowed `editableFields` (including managed Connection/secrets), duplicate contributions, dynamic identity fields, missing module exposes and missing owner-local translated catalog keys. Backend-only plugins remain valid with no frontend node definitions.

The compiler emits a stable `metadata.workflowNode.nodeType` association on each generated facet. This is regular public extension contribution metadata, **not** a second node registry or a new source manifest field. `plugmatica workflow inspect --package dist/plugin --require-ui` validates these per-action associations and the full canonical Rust-to-manifest projection (executor, schemas, resource bindings and event triggers); an event trigger generated from the backend descriptor does **not** need a React editor.

Compiler tests belong to this package's `test:compiler` command; run them from an installed source checkout. Package tests complement, rather than replace, a packed external-consumer build and actual host-loaded plugin verification.

Prefer `loadEditor: () => import('./MyEditor')` and `loadPresentation: () => import('./MyPresentation')` to avoid eager editor code in palette searches. The host resolves the catalog separately and falls back to the backend-authored generic editor if a frontend contribution is unavailable. Standalone published-toolchain and installed-browser acceptance remain separate from compiler tests.

## Public entry points

- `@plugmatica/plugin-build` — build/compiler/scaffolding APIs.
- `@plugmatica/plugin-build/vite` — supported Vite preset.
- `@plugmatica/plugin-build/tsconfig.plugin.json` — canonical plugin TypeScript base config.
- `plugmatica` — primary CLI binary.
- `plugmatica-plugin-build` — compatibility CLI alias for the same binary.

Package-internal source paths are not supported public APIs. The root currently
also re-exports Vite integration; prefer `@plugmatica/plugin-build/vite` in Vite
configuration to make that dependency explicit. The root is not a Vite-free
compiler entry point, and Vite remains a required peer for this beta. Removing
the root re-export would require a separately reviewed API migration.

## Create a plugin

After installing Plugin Build in a project, run the local CLI with
`pnpm exec plugmatica`. The following `plugmatica` commands assume the CLI is
on your PATH (or use the `pnpm exec` prefix). To bootstrap a new project without
a global installation, use:

```bash
pnpm --package=@plugmatica/plugin-build@beta dlx plugmatica create ./my-plugin --template frontend-minimal
```

List the verified starters packaged with the CLI:

```bash
plugmatica templates
plugmatica templates --json
```

Create from the closest canonical starter:

```bash
plugmatica create ./my-plugin --template frontend-minimal
plugmatica create ./my-entity-plugin --template frontend-entity
plugmatica create ./my-backend-plugin --template backend-minimal
plugmatica create ./my-full-stack-plugin --template full-stack-minimal
plugmatica create ./my-language-pack --template localization-fr-fr
```

Composition starters expose their required public-capability parameters through `plugmatica templates --json`. For example:

```bash
plugmatica create ./my-extension \
  --template frontend-extension \
  --target-surface tabs \
  --target-key customer.detail.related \
  --target-point items \
  --target-contract-id plugmatica.ui.tabs
```

The generated extension remains self-contained: it targets the versioned runtime capability with `extensionTarget.ui(...)` and does not add or import the provider plugin package. Use generated direct targets only when coupling to one exact provider plugin/version is intentional.

The packaged starters are generated from the same verified canonical examples used by the documentation and Developer MCP. Use `--template` to select a starter; `plugmatica create --profile` is retired (replace legacy `minimal` with `frontend-minimal`, `backend`/`headless` with `backend-minimal`, and `full-stack` with `full-stack-minimal`). The independent `plugmatica backend build --profile` still selects a Cargo build profile.

`manifest.source.json` must not declare `manifestVersion` or `protocolVersion`; those values are platform-owned and are materialized by the build tooling. The beta manifest/protocol contract is the current v1 contract.

## Build, package and install

Generated starters expose a source-less public lifecycle from the project root:

```bash
pnpm install
pnpm check
pnpm build
pnpm plugin:package
```

Backend/full-stack starters require the public descriptor executable once:

```bash
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.0 plugmatica-describe
```

`plugmatica backend build` compiles the guest and generates `backend/descriptor.json`; `plugmatica package` assembles `dist/plugin`.

For local development, once the compatible Runtime API, Runtime Shell and
Keycloak images are published and accessible, use Docker with Compose to start
the packaged development target and hot-install the package:

```bash
plugmatica dev up
pnpm plugin:dev
```

The target uses loopback-only published ports. The images are released separately from the SDK. `plugmatica dev install` validates the package, copies it into the Runtime API container and calls the authenticated reconciliation endpoint, so a same-version development build can be refreshed without cloning Plugmatica.

```bash
plugmatica dev status
plugmatica dev logs --service runtime-api
plugmatica dev stop
plugmatica dev reset
```

For another supported runtime that exposes a filesystem bundle root, the generic install command remains available:

```bash
plugmatica install --bundle-root /path/to/runtime-plugins
```

No Plugmatica source checkout or repository-only packaging tool is part of this public lifecycle.

For local `plugmatica install --bundle-root`, an assembled manifest must use a
single filesystem path segment for both plugin `key` and `version`. Paths with
`/`, `\\`, directory traversal (`..`) or control characters are rejected
before replacement of a destination. This safeguard protects neighbouring
bundle directories; the normal plugin manifest contract still applies.

## i18n maintenance

Use the advisory i18n doctor to find unused keys, duplicate/variant copy and local messages that can reuse `$common` vocabulary:

```bash
plugmatica i18n doctor --manifest manifest.source.json
```

Large plugins can author flat dictionaries as feature fragments under `frontend/i18n-src/<locale>/`; the compiler materialises the unchanged runtime resource at `frontend/i18n/<locale>.json`. Add `--strict` when you deliberately want doctor findings to fail CI.

## Beta stability

This package is part of the Plugmatica public beta developer-tooling API. Compiler diagnostics and validation may become stricter when they prevent ambiguous/unsafe plugin contracts, but public configuration and exported APIs follow the normal versioned/release-noted compatibility process.

## Documentation

Plugin development guide: https://plugmatica.com/plugmatica/plugin-development/intro

Frontend/compiler guidance: https://plugmatica.com/plugmatica/plugin-development/frontend/

### Full-stack Workflow node starter and packaged-contract inspection

`plugmatica create ./workflow-demo --template full-stack-workflow-node --plugin-key acme.workflow-label` creates an independently packaged, portable Rust + React Workflow action loaded by the Plugmatica host. `defineWorkflowNode()` owns the catalog, editor and canvas presentation; the host controls Connections, mappings and persistence.

After `pnpm build && pnpm plugin:package`, run `plugmatica workflow inspect --package dist/plugin --require-ui` to audit compiled artifacts. You can pass `--registry-json` with an exported effective `/api/workflow-node-types` response to check active backend identity. The result intentionally does not claim the UI ran in a browser. The CLI reports package integrity (`packageStatus`) and effective-registry agreement (`registryStatus`) independently: a valid package with a missing/mismatched runtime node returns `packageStatus: valid`, `registryStatus: mismatch`, and a nonzero exit. `browserStatus` remains `not_checked` until a real installed-browser test. Bad registry JSON is a registry-evidence error, never a reason to call intact package assets corrupt.

## Shipped-template verification

Run `pnpm run check:package` in this package after building its dependencies. The native scaffold suite checks the twelve templates shipped with the CLI. Their canonical sources and generation commands are in the SDK repository's `examples/` directory.

## Compiler semantic regression

`pnpm test:semantic-contracts` runs thirteen native compiler/semantic cases; `test:compiler` also includes the other compiler cases. See the [case guide in the SDK source repository](https://github.com/plugmatica/plugmatica-sdk/blob/main/frontend/packages/plugin-build/scripts/release/README.md).

## License

The TypeScript tooling is MIT. The npm distribution also contains
Apache-2.0 backend starter source and declares `MIT AND Apache-2.0`.
Both licence texts are included; scaffolded projects retain the applicable
starter notices without prescribing a licence for the author's new code.
