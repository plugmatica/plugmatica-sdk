import { defineConfig } from "vitest/config";

// Compiler and scaffold fixtures mutate temporary trees and may launch Vite.
// Serial execution retains the historical CLI-suite isolation semantics.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
