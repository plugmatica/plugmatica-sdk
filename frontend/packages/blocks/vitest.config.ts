import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    restoreMocks: true,
    setupFiles: ["./test/setup.ts"],
  },
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "react-hook-form",
      "@plugmatica/plugin-sdk",
      "@plugmatica/ui-kit",
    ],
  },
});
