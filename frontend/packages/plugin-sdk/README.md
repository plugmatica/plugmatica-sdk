# @plugmatica/plugin-sdk

The supported frontend runtime SDK for independently developed Plugmatica plugins.

## Who should use it

Frontend plugin code should use this SDK for runtime context, scoped API access, navigation, routes, sessions and extension execution. Plugins must not import runtime-shell internals or the host router directly.

## Installation

```bash
pnpm add @plugmatica/plugin-sdk@beta
```

## Requirements

Peer requirements:

- `react ^19.0.0`
- `react-dom ^19.0.0`
- `@plugmatica/i18n ^0.1.0`
- `@plugmatica/ui-kit ^0.1.0`
- `@module-federation/enhanced 2.9.4` is optional for the normal plugin-author entry point, but required in a host that imports `@plugmatica/plugin-sdk/host` (also required by `@plugmatica/plugin-testing`)

`@plugmatica/core-sdk` is installed as a normal dependency. For host projects,
verify the installed Module Federation declaration-tooling dependencies are patched
(`adm-zip` >= 0.6.1 and `undici` >= 7.30.2 within 7.x). Repository-local pnpm
overrides are not inherited by consumers.

## Quick start

React plugin pages and renderable extensions are hooks-first, zero-prop components. Host context is already provided by the runtime:

```tsx
import { usePluginApi, usePluginRouteMatch } from "@plugmatica/plugin-sdk";

export default function CustomerPage() {
  const api = usePluginApi();
  const route = usePluginRouteMatch("/customers/:customerPid");

  void api;
  return <div>{route?.customerPid}</div>;
}
```

Use `usePluginNavigation().navigate()` for SPA navigation. Do not import the host router or parse `window.location` in plugin code.
For **external OAuth provider sign-in only**, call `await usePluginNavigation().navigateExternal?.(authorizationUrl)` after the host returns an authorised HTTPS URL. Runtime shell navigation validates and performs the full-document redirect. `navigate()` is for internal Plugmatica routes and must not receive OAuth provider URLs. Hosts without external navigation support may omit this optional capability; present an error rather than performing plugin-source `window.location.assign()`.

### Translations in static descriptors

Normal React components use the scoped runtime hook:

```tsx
const { t } = usePluginI18n();
```

When translated content must live in a module-level/static render descriptor, keep the descriptor static and render the translation at the React boundary with `PluginMessage`:

```tsx
import { PluginMessage } from "@plugmatica/plugin-sdk";

const columns = [
  {
    accessorKey: "name",
    header: () => <PluginMessage id="customers.name" />,
  },
];
```

`PluginMessage` uses the same plugin-local and `$common` / `$terms` references as `t(...)` and remains reactive to locale changes. It is not a replacement for `usePluginI18n()` in normal components.

### Entity references

Follow relationships through the field declared by your own entity rather than naming the target plugin:

```ts
const contacts = ownerEntity(api, "contact");
const customers = contacts.reference("customer");
const page = await customers.search({ text: "north", limit: 20 });
```

The runtime resolves the target from effective `EntityRef` schema metadata, derives safe indexed string fields for search, applies target read policy, and returns only a reference plus human-readable label. This keeps independently built plugins free from target-plugin frontend dependencies.

## Public entry points

- `@plugmatica/plugin-sdk` — normal plugin-author API.
- `@plugmatica/plugin-sdk/advanced` — advanced/headless extension APIs for unusual cases.
- `@plugmatica/plugin-sdk/host` — host/runtime integration; not an ordinary plugin-author API.
- `@plugmatica/plugin-sdk/extension-index` — host-internal extension index integration; test helpers use it internally.

Package-internal source paths are not public entry points. `./host` and
`./extension-index` ship for host integration but are classified **host-internal**,
not ordinary plugin-author imports. `./advanced` is a supported plugin-author
surface; it does not grant host privileges.

### Host-owned context and scope

The host mounts each federated plugin with its runtime context. Plugin components
consume `usePluginApi()`, session/navigation hooks and supported managed-resource
hooks; they must not replace that context, create a second authentication client,
choose another actor/scope or inject credentials. Root exports such as
`createPluginRuntime` and `PluginRuntimeProvider` support integration/test
composition, not a separate production runtime inside a plugin.

The optional Module Federation peer supports host-side integration. It is not
permission to bundle a private host runtime. Reuse the host's shared React, SDK,
UI Kit and query dependencies. A missing-context error should be fixed at the
host mounting/shared-dependency boundary; for isolated tests use
`@plugmatica/plugin-testing` instead of imitating production authentication.
Backend authorization remains authoritative for every request.

`matchPluginRoute` returns ordinary plain-object route parameters. Even a valid but unusual parameter named `:__proto__` is preserved as an own enumerable property without altering the result prototype; standard parameter names, optional final segments and catch-alls are unaffected. See the [SDK boundary recipes](https://plugmatica.com/plugmatica/sdk/plugin-runtime-boundaries).


## Beta stability

This package is part of the Plugmatica public beta API. Breaking public API changes are deliberate, versioned, release-noted and checked against the public API baseline. Host-only entry points may evolve more aggressively than the normal package-root plugin API and are documented as such.

## Documentation

Frontend plugin guide: https://plugmatica.com/plugmatica/plugin-development/frontend/

SDK definitions and stability: https://plugmatica.com/plugmatica/sdk/intro

## Guest and kiosk pages

A page rendered through an enabled guest surface remains an ordinary plugin page, but the runtime session actor is `guest` and the host supplies a narrow guest lifecycle capability. Plugins should not bypass that capability by calling public-session endpoints directly.

## License

MIT.


### Workflow data-source status (DX9)

`createWorkflowNodeFields(...)` exposes an advisory `WorkflowNodeFieldState.referenceStatus` for direct mapped sources: `available`, `conditional`, `optional`, or `unverified` (undefined for fixed/unset/other formulas). A direct reference no longer in the host-approved source catalogue does not count as `configured`, but is **never** deleted by read operations. Plugin code should treat status as authoring guidance, not as an access-control or publish decision; backend contracts and runtime permissions remain authoritative.

For canvas-only composition, `workflowUpstreamNodeIds(graph, targetNodeId)` derives connected predecessors. Pass this result as the optional third argument to `projectWorkflowNodePresentationFields(node, descriptor, predecessors)` to mark disconnected `$.nodes.<node>.output...` references as not configured. The returned field projection is deliberately limited to path, required/mode/configured values and **never** forwards predecessors, expressions, Connection identifiers or BlobRef tokens. `@plugmatica/blocks` `WorkflowField` displays a host-translated warning for an unverified direct reference. See the Workflow developer guide and `WORKFLOW_IMPLEMENTATION_HISTORY.md`.
