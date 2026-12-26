# @plugmatica/blocks

Props-first UI compositions built from the existing Plugmatica UI-kit, with the
original resource, mutation and editor helpers retained. Blocks has no stylesheet,
new design tokens, router, cache, inferred endpoints or domain DTOs.

## Install

```bash
pnpm add @plugmatica/blocks@beta @plugmatica/ui-kit@beta @plugmatica/plugin-sdk@beta @plugmatica/i18n@beta react react-dom react-hook-form
```

Host-loaded plugins must use the host's compatible shared dependency instances.

## Visual blocks

| Export                | Composition                                                |
| --------------------- | ---------------------------------------------------------- |
| CollectionPage        | Page + PageHeader + CollectionBlock                        |
| CollectionBlock       | DataTable + empty/error feedback                           |
| FormBlock             | Form + typed fields + error summary + actions              |
| EditorSheet           | Sheet + FormBlock + guarded dirty dismissal                |
| ConnectionPickerSheet | Sheet + provider-neutral host-managed Connection selection |
| SettingsBlock         | Card + FormBlock                                           |
| DetailsBlock          | Card + DescriptionList                                     |
| ConfirmDialog         | Dialog + guarded async confirmation                        |

```tsx
import {
  CollectionPage,
  usePluginResource,
  useResourceTable,
} from "@plugmatica/blocks";

const resource = usePluginResource<RecordRow[]>("/records");
const table = useResourceTable(resource);
return (
  <CollectionPage<RecordRow>
    extension="records.list"
    header={{ title: t("records.title") }}
    table={{
      ...table,
      columns: [{ accessorKey: "name", header: t("records.name") }],
      getRowId: (record) => record.id,
      rowActions: [{ key: "edit", onSelect: openEditor }],
      empty: { title: t("records.empty") },
    }}
  />
);
```

This fragment assumes the plugin owns RecordRow, translations and openEditor.
Use stable local definitions: the compiler recognizes blocks and forwards nested
identities to standard UI-kit components. Put lifecycle spreads first. Keep
field/action identities static; use hidden/disabled flags instead of filtering
configuration. Existing renderRowActions and domain-content escape hatches remain.

## Package boundaries

UI-kit owns visual primitives and semantic contracts; Data-viz owns charts.
Blocks owns reusable UI combinations and general lifecycle. Plugins own DTOs,
permissions, validation, API calls, revision checks and navigation. Plugins never
import another plugin; use locally declared runtime extension targets instead.
The package needs no additional provider or federation singleton. It uses the
host's existing React, UI-kit, plugin SDK and React Hook Form peers.

## Documentation

The dedicated public docs section is `/blocks/intro`, with runnable previews, exact
demo source, integration recipes, API-at-a-glance tables, compiler/builder rules,
accessibility behavior and a registry-driven interactive gallery. The site is
maintained separately from this SDK repository; focused demo source remains
under `src/demo/*` in the Blocks package.
Public documentation and live examples: https://plugmatica.com/plugmatica/blocks/intro

For an isolated package consumer, install the compatible beta releases of
`@plugmatica/blocks`, `@plugmatica/ui-kit`, `@plugmatica/plugin-sdk`, and their
required peers. In a Plugmatica plugin, use the versions shared by the host;
plugins remain host-loaded Module Federation remotes, not standalone apps.

## Resource and mutation contracts

`usePluginResource<T>(path, body?, options?)` uses the current plugin-scoped API.
Omitting the body or passing `undefined` means GET. Any JSON body, including
`null`, `false` or `0`, means POST. Pass `undefined` as the second argument when
supplying GET options in the third argument; there is no explicit method option.
POST is for **read/search endpoints only**, never side-effectful creation. Body
content, not object reference equality, determines request identity. Bodies must
be JSON-serializable. Scoped API changes always clear prior data, even when
`keepPreviousData` is enabled; callers cannot override this scope boundary.

`useAsyncResource<T>(load, options?)` supports typed-client adapters. Memoize
`load` with `useCallback`. It receives an AbortSignal; a generation guard also
ignores obsolete responses when a client cannot forward that signal. Read-only
execution begins in a microtask so StrictMode's abandoned probe can be cancelled
before transport. A changed loader clears data unless `keepPreviousData` is
explicitly enabled. A changed `scopeKey` or `enabled: false` always hides prior
data. An obsolete refresh callback is refused after ownership changes.

Both return `value`, `error`, `loading`, `refresh`, `reload` and `setValue`.
`refresh()` is safe for events: failure populates `error` and returns undefined.
`reload()` returns the loaded value and rejects on failure, cancellation or a
disabled resource. Catch that rejection at imperative call sites. Background
refresh retains rows; error presentation follows the owning UI component.
These hooks do not deduplicate different hook instances or cache across screens.

`useAsyncAction(fn)` supplies `pending`, `error`, `run`, `isPending`, and `reset`.
`run` resolves to `{ status: "success", value }`, `{ status: "error", error }`,
or `{ status: "busy" }`. It captures synchronous exceptions and rejections.
Writes are not aborted on unmount: cancellation cannot undo a server mutation.
Only React state updates are suppressed after unmount.

`ResourceError`, `ResourceLoading` and `ResourceBoundary` use existing UI-kit
components. Generic errors do not expose raw server details; HTTP 403/404 receive
shared permission/not-found text. Plugin-specific wording can be passed to
`ResourceError`. `ResourceBoundary` accepts a render function for non-table
content; `useResourceTable` binds lifecycle props to DataTable or CollectionBlock.
Host navigation and path observation belong to `@plugmatica/plugin-sdk`, not Blocks.
Use `usePluginCurrentPath()` for reactive paths, `usePluginRouteMatch()` for route
parameters and `usePluginNavigation()` for navigation. Embedded hosts without a
subscription still work. The former `usePluginPath()` export was removed during
pre-public development; it is not part of the first public `0.1.0` beta. Migrate
pre-public consumers to `usePluginCurrentPath()` from the SDK. There is no
compatibility alias.

## Verification

From the SDK repository root, run the package typecheck, test suite and build
after a frozen dependency install:

```bash
pnpm --filter @plugmatica/blocks run typecheck
pnpm --filter @plugmatica/blocks run test
pnpm --filter @plugmatica/blocks run build
```

These source/package checks do not replace host-integrated plugin acceptance or
public API release approval. The documentation build belongs to the separate
documentation repository.

## Dependent Connection configuration presets

Connection types may optionally annotate an `enum` property inside `configSchema.properties` with `x-plugmatica-presets`: an object mapping enum values to sibling configuration values. The shared `ConnectionEditorForm` applies all declared sibling values when the selector changes; both Settings Connections and the contextual `ConnectionPickerSheet` use the same implementation. The selected preset is also applied on creation to keep defaults consistent. Example:

```json
{
  "properties": {
    "region": {
      "type": "string",
      "enum": ["us", "eu"],
      "default": "us",
      "x-plugmatica-presets": {
        "eu": { "apiOrigin": "https://api.example.eu" },
        "us": { "apiOrigin": "https://api.example.com" }
      }
    },
    "apiOrigin": { "type": "string", "x-plugmatica-ui": "readonly" }
  }
}
```

Presets change only explicitly declared non-constant, non-hidden sibling _config_ fields, never write-only credential fields. Use `x-plugmatica-ui: "readonly"` on fully derived fields. The provider and host must **still validate** the resulting Connection before any network egress; presets are only an authoring aid and introduce no plugin-to-plugin dependencies.

## License

MIT.
