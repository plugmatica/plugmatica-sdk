# Releasing Plugmatica SDK

This repository owns SDK builds, public API contracts and publication. Its six
npm packages and five crates intended for crates.io publication are listed in
[README.md](README.md). The root npm workspace package is private; the manifest
crate and the contract and packaging tools are source-only.

## Release contract

The initial release targets `0.1.0`. Package and crate versions are independent;
npm `beta` is a distribution tag, not a SemVer prerelease suffix. Publish only
reviewed versions, in dependency order:

- npm: `@plugmatica/core-sdk` before `@plugmatica/plugin-sdk` and
  `@plugmatica/plugin-build`; `@plugmatica/plugin-query`, `@plugmatica/blocks`
  and `@plugmatica/plugin-testing` follow Plugin SDK.
- crates.io: `plugin-protocol` and `plugin-sdk-macros` before `plugin-sdk`,
  followed by `plugin-sdk-tests`. `plugmatica-plugin-describe` requires
  `plugin-protocol`.

Registry versions cannot be overwritten. Release artifacts must correspond to
an approved source revision and be tested before publication. Verify actual
registry installation and integrity after publication, including npm provenance.
Maintainers review upstream UI/protocol compatibility separately. Dry-run file
inventories and synthetic fixtures are not consumer acceptance.

## Verification

Use the pinned toolchains and committed lockfiles. The native development
commands are documented in [README.md](README.md). Public CI runs the
[frontend checks](.github/workflows/verify-frontend.yml),
[Rust checks](.github/workflows/verify-rust.yml) and
[Git history secret scan](.github/workflows/secret-scan.yml) independently of any
private checkout. Native build and test coverage is configured for Linux, macOS
and Windows; extended API, protocol, starter, package, security and WASM/WASI
checks run on Linux. `pnpm verify` is a development shortcut, not a release gate.

Production advisory and licence checks use the repository's
[dependency licence policy](release/dependency-licence-policy.json). Licence
exceptions do not waive applicable distribution or attribution obligations.

Publication requires separate maintainer authorization. Protected npm and
crates.io publication workflows and complete independent release acceptance
are not yet implemented. The existing verification workflows never publish.
Passing development checks or pushing source to GitHub does not authorize a
registry write.
