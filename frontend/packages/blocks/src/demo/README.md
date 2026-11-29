# Blocks documentation demos

These examples are the source of truth for the public Blocks previews.

- Put public examples at `src/demo/<group>/<name>.tsx`. The docs registry intentionally ignores root-level files and helper modules.
- Import Blocks through `@plugmatica/blocks`. The code displayed by the docs is the exact source in these files, so examples should read like public-package usage rather than package-internal implementation code.
- Keep examples deterministic, local-data-only and safe to render repeatedly. Do not call a plugin API, depend on authentication, or persist browser state. For capability-backed blocks, pass a local in-memory implementation of only the public client methods the demo needs.
- Prefer one behavior per example. Important failure, loading, empty, validation, focus and retry states deserve their own demo instead of one large playground.
- Reference every public example from a Blocks guide with `<Demo pkg="blocks" src="..." />`. The shared source guard checks that registered demos and guide references stay in sync.
- The gallery reads the same registry automatically; do not create gallery-only examples.

After installing dependencies and building the SDK, run `pnpm --filter @plugmatica/blocks test` from the repository root. This includes the native source and type contracts. Rendered guide/demo checks belong to the documentation build.

W6 component audit examples: `collection/conditional-sections` demonstrates stable semantic owner slots; `collection/protected-rows` differentiates recoverable refresh and access denial; `confirm-dialog/retarget-focus` demonstrates controlled record identity and return focus. All use local React state and require no plugin API.
