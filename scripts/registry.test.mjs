import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanEnv, npm, sdk } from "./_internal/registry.mjs";
test("consumer process strips inherited npm config and credentials", () => {
  const before = process.env.NPM_TOKEN,
    previousRegistry = process.env.npm_config_registry;
  try {
    process.env.NPM_TOKEN = "test-not-a-token";
    process.env.npm_config_registry = "https://example.invalid";
    const env = cleanEnv();
    assert.equal(env.NPM_TOKEN, undefined);
    assert.equal(env.npm_config_registry, "https://registry.npmjs.org/");
  } finally {
    if (previousRegistry === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = previousRegistry;
    if (before === undefined) delete process.env.NPM_TOKEN;
    else process.env.NPM_TOKEN = before;
  }
});

test("sanitized npm configuration is actually accepted by npm", () => {
  assert.equal(
    npm(["config", "get", "registry"], sdk, { capture: true }).trim(),
    "https://registry.npmjs.org/",
  );
});
