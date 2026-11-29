# Full-stack package example

One plugin package with frontend and backend facets. The frontend uses the public
`usePluginApi()` client to call `GET /hello`, implemented by `plugmatica-sdk`'s
`PluginRegistry::route_with_access` in the Rust backend. The installed host
mediates authentication, authorization and guest execution policy.

This is the canonical source for the `full-stack-minimal` portable starter.
Generated projects carry a native `plugmatica-testing` regression, an independent
Cargo workspace and public dependency versions. They need no monorepo checkout.

Install the Rust WASM target and descriptor tool once:

```bash
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.1.0 plugmatica-describe
```

From a generated project: `pnpm install`, `pnpm check`, `pnpm build`,
`pnpm plugin:package`. Once the separately released development images are
available, run `pnpm dev:target` and `pnpm plugin:dev`.
The generated `pnpm build` intentionally runs `plugmatica backend build`
**before** the frontend build: Vite projects backend-owned metadata from
`backend/descriptor.json` into `manifest.json`. If you regenerate a backend
descriptor separately, rerun `pnpm frontend:build` before packaging. Do not
hand-edit either generated file to work around a projection mismatch.
Call `GET /api/plugins/<your-plugin-key>/api/hello` with a development-target
access token and check `message: "Hello from the backend"`.
No `Authorization` header must be denied by the installed runtime; native
`TestRuntime` tests alone cannot prove host authorization.

## Optional PDX-16 installed-host Variable acceptance

The backend also declares one **required, current-scope-only secret**
`<your-plugin-key>:acceptance.probe` and an independent
`GET /required-variable` route. `/hello` does **not** depend on this Variable:
existing frontend/API examples keep working without administration.

The probe route intentionally returns only `{ "configured": true }` after
successful host resolution, never the secret itself. Before provisioning the
host must reject the route with `required_configuration_variable_missing`
(HTTP 500) and a non-secret repair descriptor. A signed-in runtime admin must
be able to provision the declared key using
`PUT /api/managed-resources/variables/<url-encoded-key>` with
`{ "value": "<fixture-secret>" }`; unauthenticated callers must be denied.
The PDX-16 `--host-variables` runner performs these checks and deletes its
fixture value, on a **disposable local development runtime only**. Do not run
this write/delete probe against a shared or production runtime. Native guest
tests verify the declaration and route wiring, **not** installed authorization.
