# Frontend entity starter

A typed, cancellation-aware frontend example for the current plugin's `customer`
entity. It uses `ownerEntity()` from the public SDK, `useAsyncResource()` and
`useResourceTable()` from Blocks, and one compiler-visible `CollectionBlock`.

- `ownerEntity<Customer>(api, "customer").list({ limit, cursor }, { signal })`
  preserves the runtime's owner-scoped entity route, cancellation and cursor
  contract. `nextCursor` is not a total count: the page offers Previous/Next
  controls instead of pretending a server page is the entire dataset.
- A changed host API owner clears the resource immediately; outstanding reads
  cannot commit stale rows. A refresh keeps same-scope content, and a failed
  read shows the standard safe feedback with Retry. The UI never prints raw
  server errors.
- Columns and `getRowId` have stable domain keys. `customer.list.table` is an
  intentional public identity retained from the original example. The new
  Previous/Next controls have separate static action identities.
- The backend-owned entity schema and access policy are authoritative. This
  **frontend-only** starter demonstrates the *consumer* of a plugin-owned
  entity; to make the list function in an installed package, add that entity
  to the same package's backend facet. It does not create a cross-plugin
  package dependency or fabricate a sample entity from browser state.

For a resource response that needs query caching and cross-screen invalidation
instead, use `@plugmatica/plugin-query`, not another `useAsyncResource` cache.
For entity creation, use the same package-owned `ownerEntity().create(value)`
API with `useCrudEditor` and `FormBlock`; preserve write failure as a rejected
Form submission and only call `resource.refresh()` after confirmed persistence.

From an installed SDK checkout or scaffolded project, run the example frontend
test, typecheck and build commands. The SDK contributor workflow also checks
the portable projection; do not edit its generated templates independently.

## Executable example tests

`frontend/tests/entityLifecycle.test.tsx` runs with Vitest, React Testing Library
and the **public** `@plugmatica/plugin-testing` runtime harness. It exercises
owner-scoped requests, opaque cursor navigation, empty results and safe error
feedback against the rendered page, rather than inspecting implementation text.
The test is intentionally outside `src/`, so production TypeScript compilation
and the manifest/compiler scan do not treat test-only JSX as an exposed module.

After installing the example frontend's dependencies in an appropriate
development workspace, run `pnpm --dir frontend test`. The portable template
projects the same test and public semver dependencies for independently
scaffolded plugins. These tests do **not** require a running backend database.
