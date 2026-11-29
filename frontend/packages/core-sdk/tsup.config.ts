// tsup.config.ts

import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  platform: "neutral",
  target: "es2020",
  bundle: true,
  external: ["@plugmatica/semantic-contracts"],
  treeshake: true,
  splitting: true,
  sourcemap: true,
  dts: true,
  clean: true,
  outDir: "dist",
});
