import { defineConfig } from "vitest/config";
import {
  reactVitestExternalDependencies,
  resolveReactVitestAliases,
} from "../../scripts/vitest/react-vitest-identity.mjs";

/**
 * All React renderers, query observers and plugin runtime providers must
 * resolve one React module instance in the pnpm workspace. Without this,
 * QueryClientProvider can import a second React dispatcher and throw the
 * same invalid-hook-call error before any plugin-query code is exercised.
 *
 * Dedupe is still useful, but a physical renderer-anchored React alias is
 * required for Vite-inlined source imports to share the native dispatcher.
 * React-consuming dependencies must also be inlined: Vitest otherwise uses
 * native Node resolution inside the separately installed OSS pnpm store.
 */
export default defineConfig({
  resolve: {
    alias: resolveReactVitestAliases(__dirname),
    dedupe: [
      "react",
      "react-dom",
      "@tanstack/react-query",
      "@plugmatica/plugin-sdk",
    ],
  },
  test: {
    environment: "jsdom",
    server: {
      deps: {
        // pnpm can install React separately in the root and OSS workspaces.
        // Keep the tested React/DOM/Testing Library renderer native, but run
        // React-dependent plugin libraries through Vite so their React imports
        // obey resolveReactVitestAliases(). Externalized dependencies bypass
        // Vite aliases and can capture the OSS React hook dispatcher instead.
        external: reactVitestExternalDependencies,
        inline: [
          "@tanstack/react-query",
          "@plugmatica/plugin-sdk",
          "@plugmatica/ui-kit",
          "@plugmatica/i18n",
        ],
      },
    },
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    restoreMocks: true,
  },
});
