# Frontend extension starter

A self-contained UI extension that contributes to a public runtime capability.

The extension uses `extensionTarget.ui(...)` with the target surface/key/point and versioned contract. It does not import the plugin that happens to provide that capability and does not need that provider package in `package.json`.

`plugmatica create` materializes a capability selector from the target surface/key/point and contract you supply. The generated plugin remains self-contained and does not depend on the provider plugin package.
