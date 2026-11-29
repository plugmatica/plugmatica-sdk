# Compiler semantic regression cases

`semantic-replay-cases.mjs` supplies thirteen native compiler/semantic scenarios to `src/compiler/semanticContracts.test.ts`. Run `pnpm --filter @plugmatica/plugin-build test:semantic-contracts` after installing and building the SDK. The cases cover identity, aliases, fields, columns, tabs, wizard anchors, diagnostics, transforms and generated target contracts. They run against the real compiler and Core SDK, not stubs.
