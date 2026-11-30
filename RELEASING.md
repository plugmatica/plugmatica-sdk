# Releasing Plugmatica SDK

This repository owns SDK builds, public API contracts and publication. Its six
npm packages and six crates intended for crates.io publication are listed in
[README.md](README.md). The root npm workspace package is private; the contract
and packaging tools are source-only.

## Release contract

The initial release targets `0.1.0`. Package and crate versions are independent;
npm `beta` is a distribution tag, not a SemVer prerelease suffix. Publish only
reviewed versions, in dependency order:

- npm: `@plugmatica/core-sdk` before `@plugmatica/plugin-sdk` and
  `@plugmatica/plugin-build`; `@plugmatica/plugin-query`, `@plugmatica/blocks`
  and `@plugmatica/plugin-testing` follow Plugin SDK.
- crates.io: `plugmatica-protocol` and `plugmatica-sdk-macros` before `plugmatica-sdk`,
  followed by `plugmatica-testing`. `plugmatica-describe` requires
  `plugmatica-protocol`. `plugmatica-manifest` also requires the published
  protocol crate and has a separate release target.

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

## Publication workflows

Both workflows are manually dispatched from `main`. Their default is
verification only (`publish=false`), including in a private repository.
Only the canonical public repository may enter the protected publishing jobs.
Publishing requires separate maintainer authorization; pushing a commit or
passing a dry run does not authorize registry writes.

- [npm release](.github/workflows/release-npm.yml): checks the frozen source,
  packs the six exact tarballs, and installs them in an independent npm
  consumer without overrides. It checks declarations, CLI/starter build,
  production advisories and licences. Publishing uses the retained tarballs
  and the candidate digest; independent registry acceptance verifies integrity,
  beta tags, provenance and repeats the consumer checks. Use trusted publishing
  after initial package creation; bootstrap authentication is first-release
  only. The `npm-release` environment must explicitly enable publication.
- [Rust release](.github/workflows/release-crates.yml): verifies the frozen
  Rust source and uses native Cargo multi-package publication. Select
  `libraries` first (the four public library crates), then `descriptor` once
  the libraries are available on crates.io. Select `manifest` to publish only
  `plugmatica-manifest` after the protocol crate is available. Each target runs Cargo's verified
  publication dry run before the protected `crates-release` job. The first
  release uses scoped bootstrap authentication. Cargo verifies the packages
  again when publishing, from the same source revision; this is not an
  exact-archive promotion mechanism. The registry consumer builds the four
  libraries natively and for WASM, installs the descriptor binary with
  its packaged lockfile, or exercises the manifest library with its schema
  feature and the same registry protocol identity. This initial release workflow tests registry version
  0.1.0; update the consumer pins for subsequent release versions.

Neither registry supports overwriting a published version. An interrupted
multi-package release is not atomic. For npm, retry only failed jobs of the
same run; a retry can skip only identical already-published tarballs tagged
`beta`. For Rust, inspect the actual registry state and crate ownership before
recovery; use native Cargo for remaining unpublished crates after review, and
never publish a different artifact over an existing version. Do not skip
package verification to overcome a bootstrap or dependency-order failure.

The repository-local Undici override is not a downstream security fix.
Independent consumer audits must pass without inheriting it before npm
publication. The Rust dependency and distribution licence/attribution review,
upstream UI/protocol origin review, main-branch CI and registry name ownership
checks remain maintainer release prerequisites. The workflows do not replace
private cross-owner/runtime qualification.
