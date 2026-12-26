import assert from "node:assert/strict";
import type { RuntimeUiExtension } from "@plugmatica/core-sdk";

import {
  FederatedModuleLoadError,
  toFederatedModuleLoadError,
  toUiExtensionRuntimeError,
} from "./runtimeErrors";
import { test } from "vitest";

test("runtimeErrors runtime and contract behavior", async () => {
  const context = {
    pluginIdentifier: "plugmatica.customer-insights",
    module: "./CustomerRisk",
    remoteUrl: "/plugins/customer-insights/remoteEntry.js",
    remoteName: "plugmatica_customer_insights",
  };

  const stale = toFederatedModuleLoadError(
    new Error("Module './CustomerRisk' was not exposed by this remote"),
    context,
  );
  assert.equal(stale.code, "stale_manifest_module_mismatch");
  assert.match(
    stale.message,
    /manifest and deployed remote appear out of sync/i,
  );
  assert.equal(stale.pluginIdentifier, context.pluginIdentifier);
  assert.equal(stale.module, context.module);

  const unavailable = toFederatedModuleLoadError(
    new TypeError("Failed to fetch dynamically imported module"),
    context,
  );
  assert.equal(unavailable.code, "remote_unavailable");
  assert.equal(unavailable.retryable, true);
  assert.match(unavailable.message, /remote entry/i);

  const item = {
    id: "customer-risk",
    pluginIdentifier: context.pluginIdentifier,
    pluginVersion: "1.0.0",
    targetPluginIdentifier: "plugmatica.customer",
    extensionKey: "customer-risk",
    module: context.module,
    order: 100,
    contract: { id: "plugmatica.tabs.items", version: "^1.0.0" },
    kind: "ui",
    target: { surface: "tabs", key: "customer.detail.tabs", point: "items" },
  } as RuntimeUiExtension;

  const uiError = toUiExtensionRuntimeError(item, stale);
  assert.equal(uiError.code, "extension_manifest_module_mismatch");
  assert.equal(uiError.extensionId, item.id);
  assert.equal(uiError.pluginIdentifier, item.pluginIdentifier);
  assert.match(uiError.message, /customer-risk/);
  assert.ok(uiError.cause instanceof FederatedModuleLoadError);
});
