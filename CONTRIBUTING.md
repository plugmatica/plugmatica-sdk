# Contributing

Build and test the affected SDK packages or Rust crates using the commands in [README.md](README.md). Preserve public APIs, add regression tests and update canonical examples and documentation when applicable. Do not commit secrets, generated build caches or local dependency links. Open changes for review against the public repository.

Before submitting changes, use the affected native commands in the README:
`pnpm build`, `pnpm typecheck`, `pnpm test` for frontend, and
`cargo test --locked --workspace` in `backend/rust` for Rust. Shared protocol
changes require both. CI additionally runs the repository-owned API, protocol,
starter, dependency identity, package contents and security checks. The API
baseline is the reviewed standalone SDK contract; do not regenerate it to hide
drift. Review intentional changes to package exports, upstream pins, licences
and lockfiles. Staff qualification is separate from contributor development.
