# plugin-package

Unpublished SDK-owned Rust tool for packaging backend plugin artifacts. It reads
an author-owned `manifest.source.json` and the generated backend descriptor,
validates them using `plugmatica-manifest` and `plugmatica-protocol`, and assembles the
runtime package. It is not an npm plugin publisher or a runtime installer service.

From this directory, using the pinned Rust toolchain:

```bash
cargo build --locked
```

CLI: `plugin-package pack <plugin-root> <package-root>` or
`plugin-package install <plugin-root> <bundle-root>`. **These commands may replace
an existing output package directory.** Only use a new disposable output for
local testing. Do not run them against deployed or durable plugin storage.
Licence: Apache-2.0.
