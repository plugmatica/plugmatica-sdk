# TypeScript SDK

The six packages are a normal pnpm workspace. UI libraries resolve from npm, while compatible local SDK packages link within this owner. Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm typecheck` and `pnpm test` at the repository root. See package READMEs for supported APIs and examples. The public export classification in `release/package-policy.json` is used by the SDK's package audit API and tests; it is not publication authorization.
