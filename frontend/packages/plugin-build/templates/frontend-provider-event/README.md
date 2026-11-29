# Frontend provider/event starter

Self-contained provider and event-handler contributions resolved through versioned public runtime capabilities.

The examples use `extensionTarget.provider(...)` and `extensionTarget.event(...)`; they do not import a provider plugin package. Provider-returned user-facing text still follows the normal Plugmatica i18n contract through `context.i18n`.

`plugmatica create` materializes provider/event capability selectors from public keys and versioned contracts. No provider plugin package is imported or added as a frontend dependency.
