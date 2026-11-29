import { defineConfig } from "vitest/config";

// Non-DOM packaging/source checks: deliberately excluded from the default
// package Vitest config because some require built dist artefacts.
export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/**/*.check.test.ts", "test/**/*.check.test.ts"],
    fileParallelism: false,
    passWithNoTests: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
