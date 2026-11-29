# @plugmatica/plugin-testing

Official composable frontend test helpers for independently developed Plugmatica plugins.

## Who should use it

Use this package in plugin test suites that need realistic runtime context, extension resolution/execution, scoped API mocks and module-loading fixtures without booting the complete runtime shell.

## Installation

```bash
pnpm add -D @plugmatica/plugin-testing@beta @testing-library/react@^16 @tanstack/react-query@^5.90.21 @module-federation/enhanced@2.9.4
```

## Requirements

Peer requirements:

- `@module-federation/enhanced 2.9.4`
- `@testing-library/react ^16.0.0`
- `@tanstack/react-query ^5.90.21`
- `react ^19.0.0`
- `react-dom ^19.0.0`

Use Node.js 22.18+ (22.x) or 24+ for the supported SDK toolchain. Check the consuming
project lockfile for patched Module Federation declaration-tooling dependencies
(`adm-zip` >= 0.6.1 and `undici` >= 7.30.2 within 7.x). Repository-local pnpm
overrides are not inherited by consumers.

## Quick start

```tsx
import { renderPlugin, uiExtensionFixture } from "@plugmatica/plugin-testing";

const extension = uiExtensionFixture({
  targetPluginIdentifier: "plugmatica.customer",
  key: "customer.detail.tabs",
  point: "items",
});

renderPlugin(<CustomerDetail />, {
  pluginIdentifier: "plugmatica.customer",
  extensions: [extension],
});
```

The package uses the real extension index, UI resolver and execution runtime. Module Federation is replaced only at the module-loading boundary. The testing package requires the federation peer because its host SDK imports link the actual runtime module, even when the test uses an in-memory loader. This is a test-environment requirement; the ordinary `@plugmatica/plugin-sdk` plugin-author entry point does not require that optional host peer.

## Public entry points

- `@plugmatica/plugin-testing` — all supported fixtures, mocks, assertions and runtime helpers.

Helpers are intentionally composable; consumers can use runtime fixtures, API/entity mocks, contract fixtures and assertions independently.

`createMockScopedPluginApi` forwards optional request settings to `MockApiRequest.options` and models abort rejection for a pre-aborted or in-flight request. Handlers still own their own work, while the mock API rejects the caller promise on cancellation. Requests without options retain the previous recorded shape. See the [SDK boundary recipes](https://plugmatica.com/plugmatica/sdk/plugin-runtime-boundaries).


## What the fixtures prove

`renderPlugin` and `createFakePluginRuntime` use the real extension index,
resolver and execution runtime with an in-memory module loader. They provide a
test runtime context and, unless supplied explicitly, a retry-disabled
**test-only** QueryClient. This is not an instruction to create a QueryClient or
runtime provider inside a production federated plugin.

These fixtures can exercise typed component/hook behaviour, extension dispatch,
request options and caller-visible cancellation. `renderPlugin` defaults to a
permissive empty-object API mock; provide explicit API handlers and assert the
requests/results relevant to the test rather than treating that default as a
backend response contract. Aborting a mock request rejects its caller promise;
it does not undo a server write or automatically stop arbitrary handler work.

They do not prove backend authorization, real session/scope transitions,
persistence, network transport, published remote loading or shared-singleton
identity in the host. Keep installed-consumer/build evidence separate from an
actual host-loaded runtime check. Tests that need host-boundary proof must run
against that host, without importing another plugin's implementation.

## Testing integration

The package's native tests exercise the supported testing helpers. An application integrating the host SDK must also verify installed package identity, production builds and actual host behavior separately. Native tests do not certify a deployed runtime or browser layout.

## Beta stability

This package is part of the Plugmatica public beta testing API. Breaking helper changes are versioned and release-noted, and tests should target public plugin behaviour rather than runtime-shell implementation details.

## Documentation

Plugin testing guide: https://plugmatica.com/plugmatica/plugin-development/frontend/how-to/testing

Frontend plugin guide: https://plugmatica.com/plugmatica/plugin-development/frontend/

## License

MIT.
