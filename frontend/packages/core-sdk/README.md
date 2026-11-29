# @plugmatica/core-sdk

## Shared semantic contracts

The framework-free identity helpers, standard surfaces, extension targets, `PluginKey` and extension wire arrays are owned by `@plugmatica/semantic-contracts`. Core SDK re-exports those exact symbols; existing consumers can keep their imports. Runtime DTOs, authentication/query/workflow contracts and diagnostics remain here. Core protocol generation uses the SDK-owned Rust metadata.

Public Plugmatica runtime protocol and contract types shared by the plugin SDK and platform tooling. Standalone UI libraries do not depend on Core SDK.

## Who should use it

Most plugin authors should start with `@plugmatica/plugin-sdk` and `@plugmatica/ui-kit`. Install `@plugmatica/core-sdk` directly when you need the public DTOs, IDs, extension contracts or protocol constants that are intentionally shared across Plugmatica packages.

## Installation

```bash
pnpm add @plugmatica/core-sdk@beta
```

## Requirements

This package is ESM and has no peer dependencies. It is intended for modern TypeScript/JavaScript toolchains used by Plugmatica plugins and tooling.

## Quick start

```ts
import type { ActorContext } from "@plugmatica/core-sdk";

export function actorPid(actor: ActorContext): string {
  return actor.user.pid;
}
```

## Public entry points

- `@plugmatica/core-sdk` — the supported public contract surface.

Anything not exported from the package root is internal and may change without being treated as a public API change.

## Beta stability

This package is part of the Plugmatica public beta API. Breaking public-contract changes are deliberate, versioned, release-noted and checked against the repository's public API baselines.

Package versioning is independent from Plugmatica protocol versioning.

## Documentation

Full SDK and stability documentation: https://plugmatica.com/plugmatica/sdk/intro

## License

MIT.
