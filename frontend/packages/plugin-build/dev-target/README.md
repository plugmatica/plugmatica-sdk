# Plugmatica plugin development target

This Compose definition is packaged with `@plugmatica/plugin-build` and is driven by the public `plugmatica dev ...` commands. It requires compatible published Plugmatica container images, public third-party images, Docker and Compose. The images are released separately; no Plugmatica source checkout or repository bind mount is required once they are available.

Default local endpoints:

- Runtime Shell: `http://localhost:8081`
- Runtime API: `http://localhost:5150`
- Keycloak: `http://localhost:8080`
- Mailpit: `http://localhost:8025`

The local development administrator is `plugmatica-admin` with password `plugmatica-dev-admin`. These credentials are deliberately fixed for the loopback-only disposable development target and must not be used for any deployed environment.

`plugmatica dev install` copies an already assembled `dist/plugin` package into the Runtime API container and calls the authenticated runtime reconciliation endpoint. A same-version package may therefore be rebuilt and refreshed during development without publishing a new release.

Container images can be overridden for release/acceptance testing with:

- `PLUGMATICA_DEV_RUNTIME_IMAGE`
- `PLUGMATICA_DEV_SHELL_IMAGE`
- `PLUGMATICA_DEV_KEYCLOAK_IMAGE`
