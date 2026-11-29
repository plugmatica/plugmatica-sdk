# Security policy

## Supported versions

Plugmatica SDK targets its initial `0.1.0` beta release line. Once published,
security fixes will target maintained releases; use the newest compatible
approved release.
Beta status does not imply a security support SLA or production certification.

## Reporting a vulnerability

Please report vulnerabilities privately using GitHub's **Report a vulnerability**
feature on the repository Security tab. Include the affected package/version,
impact, steps to reproduce and a safe minimal example. Avoid including live
credentials, sensitive customer data or exploit details in public issues.

If private vulnerability reporting is unavailable, ask maintainers for a
private reporting channel without disclosing the vulnerability publicly.
Maintainers should enable private vulnerability reporting before public launch.

## Handling credentials

Never commit passwords, personal access tokens, npm credentials, private keys
or production configuration. Use local environment configuration and approved
secret stores. If a credential is exposed, revoke or rotate it immediately;
removing it from Git history is not sufficient. Maintainers review dependency
advisories, release provenance and reports before publishing fixes.

## Security checks

Public CI scans reachable Git history and runs the SDK's native build and tests. Dependency advisories, licensing, package contents and provenance must be reviewed before publication. A scanner failure is not a pass. Report security issues privately; do not include credentials or customer data.
