# @plugmatica/plugin-query

Optional TanStack Query helpers for Plugmatica frontend plugins.

## Who should use it

Install this package when a plugin wants TanStack Query caching/status semantics on top of the scoped Plugmatica API. Use `@plugmatica/plugin-sdk` directly when TanStack Query is unnecessary.

## Installation

```bash
pnpm add @plugmatica/plugin-query@beta @tanstack/react-query@^5.90.21
```

## Requirements

Peer requirements:

- `@tanstack/react-query ^5.90.21`
- `react ^19.0.0`

The runtime shell owns the `QueryClientProvider`. Plugin code must not introduce a second platform query client.

## Quick start

```tsx
import { useOwnerEntityListQuery } from "@plugmatica/plugin-query";

export function Customers() {
  const customers = useOwnerEntityListQuery<{ name: string }>("customer");

  if (customers.isPending) return null;
  return <div>{customers.data?.items.length ?? 0} customers</div>;
}
```

Query keys are automatically scoped by plugin identity and query callbacks receive the scoped plugin API plus an `AbortSignal`. The runtime host owns query-client lifetime: an effective authorization/session, application generation or runtime-context change starts a new cache and retires the previous one. Plugins do not read host actor/scope state to build keys, create another platform `QueryClientProvider`, or use client-side cache contents as proof of authorization; the API still authorizes each request.

For `EntityRef` fields, use the owner-reference hooks. Callers identify only their own entity and field; the runtime discovers the referenced plugin/entity dynamically:

```tsx
const customers = useOwnerEntityReferenceSearchQuery("contact", "customer", {
  text: search,
});
```

Reference search uses the shared `entityReferenceSearchDefaults`: at least 2 non-whitespace characters, a 250 ms debounce, and a default page size of 20. This prevents independently authored plugins from enumerating a complete referenced entity when a picker opens or querying on every keystroke. UI controls can use `entityReferenceSearchDefaults.minLength` for the matching minimum-character hint and `result.isDebouncing || result.isFetching` for one continuous loading state from typing through the request.

`useOwnerEntityReferenceGetQuery` hydrates one selected PID and `useOwnerEntityReferenceManyQuery` resolves a bounded set for table/reference display.

## Public entry points

- `@plugmatica/plugin-query` — the supported query-helper API.

The package deliberately does not hide TanStack Query options or introduce another state model.

Reference-many cache keys represent **sets** of PIDs: `pluginEntityQueryKeys.ownerReferenceMany` trims, deduplicates and sorts IDs, matching `useOwnerEntityReferenceManyQuery`. Use a local key for `usePluginMutation` invalidation; the hook adds plugin identity. See the [SDK boundary recipes](https://plugmatica.com/plugmatica/sdk/plugin-runtime-boundaries).

## Provider, cache and cancellation troubleshooting

| Symptom                                 | Check at the owning boundary                                                                                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing QueryClient/provider            | Confirm the host mounted its `QueryClientProvider` and the remote uses the same shared TanStack Query/React instances. Do not fix production plugin code by creating another client.                        |
| Missing plugin runtime context          | Mount the component as a host-loaded plugin. In isolated tests use `renderPlugin` from Plugin Testing.                                                                                                      |
| Invalidation misses a query             | Pass a plugin-local key to `usePluginQuery` and `usePluginMutation`; these hooks add plugin identity. Use `pluginQueryKey` only for direct QueryClient operations, not before passing a key to these hooks. |
| Filters return unrelated cached results | Include every response-shaping filter or cursor in the local key. Do not add host credentials or authorization state to plugin-owned keys.                                                                  |
| Cancelled reads keep doing work         | Forward the supplied `signal` to the scoped API request. Do not turn an abort into a successful empty response.                                                                                             |

The host retires its client on effective authorization/session, application
generation or runtime-context changes. Plugin identity in a query key is not a
replacement for that host-owned cache lifetime or server authorization. Prefer
the existing [runtime boundary recipes](https://plugmatica.com/plugmatica/sdk/plugin-runtime-boundaries)
for cache invalidation and scoped test doubles.

## Beta stability

This package is part of the Plugmatica public beta API. Breaking helper/API changes are versioned and release-noted. TanStack Query remains a peer dependency so plugin authors can reason about its own public contract directly.

## Documentation

Frontend plugin guide: https://plugmatica.com/plugmatica/plugin-development/frontend/

Testing and SDK guidance: https://plugmatica.com/plugmatica/sdk/intro

## License

MIT.
