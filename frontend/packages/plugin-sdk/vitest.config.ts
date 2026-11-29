import { defineConfig } from "vitest/config";
import {
  reactVitestExternalDependencies,
  resolveReactVitestAliases,
} from "../../scripts/vitest/react-vitest-identity.mjs";

/**
 * This package is exercised from the root and the OSS pnpm workspaces.
 * React imported by PluginRuntimeProvider must be the same instance used by
 * Testing Library's DOM renderer. Dedupe alone does not align native requires.
 */
export default defineConfig({
  resolve: {
    alias: resolveReactVitestAliases(import.meta.dirname),
    dedupe: ["react", "react-dom", "@plugmatica/ui-kit", "@plugmatica/i18n"],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "test/**/*.test.ts"],
    restoreMocks: true,
    server: {
      deps: {
        external: reactVitestExternalDependencies,
        // A native import from the second OSS pnpm store bypasses aliases and
        // can recreate a null dispatcher in SDK host/translation providers.
        inline: ["@plugmatica/ui-kit", "@plugmatica/i18n"],
      },
    },
  },
});
