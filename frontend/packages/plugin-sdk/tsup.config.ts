import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    host: "src/host.ts",
    advanced: "src/advanced.ts",
    "extension-index": "src/ExtensionIndex.ts",
  },

  format: ["esm"],
  platform: "browser",
  target: "es2022",

  /*
   * Keep this enabled.
   *
   * index.ts and host.ts both use the plugin runtime/context.
   * ESM splitting allows tsup to emit that common implementation once
   * and have both public entries reference the same generated chunk.
   *
   * This is important because PluginRuntimeProvider and usePluginApi()
   * must use the same React context instance.
   */
  splitting: true,

  bundle: true,
  treeshake: true,
  minify: false,

  sourcemap: true,
  dts: true,

  clean: true,
  outDir: "dist",

  /*
   * These are supplied by the consuming shell/application.
   * They must not be embedded inside plugin-sdk.
   */
  external: [
    "react",
    "react-dom",
    "react/jsx-runtime",
    "react/jsx-dev-runtime",

    "@plugmatica/i18n",
    "@plugmatica/core-sdk",
    "@plugmatica/ui-kit",
    "@module-federation/enhanced",
    "@module-federation/enhanced/runtime",
  ],
});
