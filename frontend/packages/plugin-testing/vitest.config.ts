import { defineConfig } from "vitest/config";

// Package tests stay source-owned. The packed downstream fixture is executed
// only in its unrelated consumer, by the separate host acceptance command.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    passWithNoTests: false,
  },
});
