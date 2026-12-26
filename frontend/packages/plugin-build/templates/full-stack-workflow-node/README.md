# Full-stack Workflow node reference (DX6)

This is an **independent plugin package source example**, not an extra operation
inside `plugmatica-workflows` or `plugmatica-sftp`. It intentionally uses only
public frontend `@plugmatica/plugin-sdk`, `@plugmatica/blocks`, `@plugmatica/ui-kit`
and the public Rust `plugmatica-sdk`. No plugin may import another plugin's source.

The example implements **Format label**:

- Rust owns `example.workflow-node:action:format-label`, command `labels.format`,
  input/output JSON Schemas, validation and retry/idempotency semantics.
- `frontend/src/nodes/FormatLabel.tsx` declares its catalog, typed editable paths
  and lazy editor/presentation using `defineWorkflowNode()`.
- `WorkflowField` renders `prefix` as a fixed value and `name` as a fixed
  value **or** a mapping/expression from a compatible earlier Workflow node.
  The host owns that mode switch, source selection, validation and persistence.
- The canvas chip comes from this plugin's own translations, not a backend UI
  schema or an import from the Workflow host.

The package deliberately has **no Connection**. Formatting text doesn't require
external credentials, so requiring a Connection just to demonstrate the picker
would be misleading. For the actual backend-owned managed Connection binding and
host-owned picker, see the SDK's backend capability examples and the public
Workflow guide. No new Connection/secret storage is created by this example.

## Create an independent plugin with the public CLI

The **registered** `full-stack-workflow-node` starter is projected from this
example into the published `@plugmatica/plugin-build` CLI. You do **not** need
to copy files from a Plugmatica source checkout.

Install the Rust WASM target and the descriptor tool before building:

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.1.0 plugmatica-describe
```

```sh
pnpm --package=@plugmatica/plugin-build@beta dlx plugmatica create ./workflow-demo \
  --template full-stack-workflow-node \
  --plugin-key acme.workflow-label \
  --name "Workflow Label"
cd workflow-demo
pnpm install
pnpm check
pnpm build
pnpm plugin:package
pnpm workflow:inspect
```

Once the separate development images are available, use `pnpm dev:target`
and `pnpm plugin:dev` to run the installed-host example.

The public CLI bootstrap example assumes the public CLI release already includes
this starter. When testing an **unpublished source delta**, use the locally
built Plugmatica CLI instead; an older published Beta may not list the template.

The CLI personalizes the package key **in both Rust and TypeScript node IDs**.
The public starter projection supplies published versions for
`@plugmatica/plugin-build`, `@plugmatica/plugin-sdk`, `@plugmatica/blocks`,
`@plugmatica/ui-kit`, `@plugmatica/i18n` and the public `plugmatica-sdk` Rust crate.
It also includes the required React and React Hook Form peers. The checked-in
source fixture intentionally uses repository-local dependencies; only the
public projection is portable.

`pnpm workflow:inspect` audits the assembled `dist/plugin` package (Rust
descriptor, WASM header, frontend exposes and all three UI contributions).
It **does not** assert an installed, enabled, current runtime release. For an
independent runtime check, save the scoped response from
`GET /api/workflow-node-types?scopeKind=oss&scopeKey=default&locale=en-GB`
and compare it with:

```sh
pnpm exec plugmatica workflow inspect --package dist/plugin --require-ui \
  --registry-json ./effective-nodes.json --json-out ./workflow-inspection.json
```

Even matching installed backend fingerprints cannot prove that the browser
loaded the editor. Open the Workflow editor and check the catalog, custom
fields, value selector, canvas chip and generic fallback independently.

Native prerequisites: Rust, `wasm32-unknown-unknown`, and the public
`plugmatica-plugin-describe` binary. See the public
[plugin development guide](https://plugmatica.com/plugmatica/plugin-development/).

Once installed and reconciled, verify the _effective_ Workflow node registry
contains `acme.workflow-label:action:format-label` (or your chosen key). Add
this action after a trigger with a text output, set prefix to `Hello, `, map
name from a prior compatible string output, save/publish, and run. Verify
`label` in the run output, then reload the draft to ensure the mapping
survived. The generic schema editor must still work when this plugin's
remote frontend cannot load.

Source examples, compiler checks and package inspections do **not** substitute
for public native builds or browser/runtime acceptance. Do not hand-edit
compiler-owned `manifest.json`, `backend/descriptor.json` or `dist/`.

## Contract checklist

| Owner           | Source                               | Contract                                                                 |
| --------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Package author  | `manifest.source.json`               | One key/version, exposes `./nodes/FormatLabel`                           |
| Rust SDK        | `backend/src/lib.rs`                 | Matching action ID, command, input/output schema, retry                  |
| Frontend SDK    | `frontend/src/nodes/FormatLabel.tsx` | Catalog/editor/presentation, editable `prefix`/`name`                    |
| Frontend plugin | `frontend/i18n/en-GB.json`           | Owner-local display strings                                              |
| Host            | `workflow.node`                      | Ownership/contract resolution, Connection controls, save/publish/execute |

Never add a private `plugmatica-workflows` dependency or introduce another
Workflow graph persistence layer. This reference stays deliberately small;
`plugmatica-sftp` remains the richer managed-Connection and BlobRef proof.
