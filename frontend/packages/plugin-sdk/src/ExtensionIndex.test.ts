import assert from "node:assert/strict";

import type { RuntimeExtension } from "@plugmatica/core-sdk";

import { createExtensionIndex } from "./ExtensionIndex";
import { test } from "vitest";

test("ExtensionIndex runtime and contract behavior", async () => {
  function extension(
    value: Partial<RuntimeExtension> &
      Pick<RuntimeExtension, "id" | "kind" | "targetPluginIdentifier">,
  ): RuntimeExtension {
    const common = {
      pluginIdentifier: "plugmatica.contributor",
      pluginVersion: "1.0.0",
      extensionKey: value.id,
      module: `./${value.id}`,
      order: 100,
      contract: { id: "plugmatica.test", version: "^1.0.0" },
      ...value,
    } as RuntimeExtension;
    return common;
  }

  const fixture: RuntimeExtension[] = [
    extension({
      id: "ui-b",
      kind: "ui",
      targetPluginIdentifier: "plugmatica.customer",
      order: 20,
      target: { surface: "tabs", key: "customer.detail.tabs", point: "items" },
    }),
    extension({
      id: "ui-a",
      kind: "ui",
      targetPluginIdentifier: "plugmatica.customer",
      order: 20,
      target: { surface: "tabs", key: "customer.detail.tabs", point: "items" },
    }),
    extension({
      id: "ui-other-plugin",
      kind: "ui",
      targetPluginIdentifier: "plugmatica.orders",
      order: 1,
      target: { surface: "tabs", key: "customer.detail.tabs", point: "items" },
    }),
    extension({
      id: "hook",
      kind: "operation_hook",
      targetPluginIdentifier: "plugmatica.customer",
      order: 5,
      target: {
        surface: "form",
        key: "customer.detail.form",
        operation: "submit",
      },
      phases: ["before"],
    }),
    extension({
      id: "event",
      kind: "event_handler",
      targetPluginIdentifier: "plugmatica.customer",
      target: { event: "customer.saved" },
    }),
    extension({
      id: "provider",
      kind: "provider",
      targetPluginIdentifier: "plugmatica.customer",
      target: { provider: "customer.avatar" },
    }),
  ];

  {
    const index = createExtensionIndex(fixture);
    const firstUiBucket = index.ui(
      "plugmatica.customer",
      "tabs",
      "customer.detail.tabs",
      "items",
    );
    assert.deepEqual(
      firstUiBucket.map((item) => item.id),
      ["ui-a", "ui-b"],
      "priority ties must use deterministic id ordering",
    );
    assert.equal(
      index.ui("plugmatica.customer", "tabs", "customer.detail.tabs", "items"),
      firstUiBucket,
      "hot lookups should return the retained sorted bucket without allocating another array",
    );
    assert.equal(
      index.ui("plugmatica.customer", "tabs", "missing", "items").length,
      0,
    );
    assert.deepEqual(
      index
        .ui("plugmatica.orders", "tabs", "customer.detail.tabs", "items")
        .map((item) => item.id),
      ["ui-other-plugin"],
    );
    assert.deepEqual(
      index
        .operationHooks(
          "plugmatica.customer",
          "form",
          "customer.detail.form",
          "submit",
        )
        .map((item) => item.id),
      ["hook"],
    );
    assert.deepEqual(
      index
        .events("plugmatica.customer", "customer.saved")
        .map((item) => item.id),
      ["event"],
    );
    assert.deepEqual(
      index
        .providers("plugmatica.customer", "customer.avatar")
        .map((item) => item.id),
      ["provider"],
    );
    assert.equal(
      index.uiForSurface("plugmatica.customer", "tabs", "customer.detail.tabs")
        .length,
      2,
    );
    assert.equal(
      index.operationHooksForSurface(
        "plugmatica.customer",
        "form",
        "customer.detail.form",
      ).length,
      1,
    );
    assert.equal(index.stats.total, fixture.length);
    assert.equal(Object.isFrozen(index.all), true);
  }

  {
    const first = createExtensionIndex(fixture);
    const rebuilt = createExtensionIndex([
      ...fixture,
      extension({
        id: "ui-new",
        kind: "ui",
        targetPluginIdentifier: "plugmatica.customer",
        order: 10,
        target: {
          surface: "tabs",
          key: "customer.detail.tabs",
          point: "items",
        },
      }),
    ]);
    assert.deepEqual(
      first
        .ui("plugmatica.customer", "tabs", "customer.detail.tabs", "items")
        .map((item) => item.id),
      ["ui-a", "ui-b"],
    );
    assert.deepEqual(
      rebuilt
        .ui("plugmatica.customer", "tabs", "customer.detail.tabs", "items")
        .map((item) => item.id),
      ["ui-new", "ui-a", "ui-b"],
      "bootstrap refresh should replace the index instead of mutating old buckets",
    );
  }

  {
    const large: RuntimeExtension[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      large.push(
        extension({
          id: `large-${String(i).padStart(5, "0")}`,
          kind: "ui",
          targetPluginIdentifier: `plugmatica.target.${i % 200}`,
          order: i % 7,
          target: {
            surface: "tabs",
            key: `entity.${i % 500}.tabs`,
            point: i % 2 === 0 ? "items" : "actions",
          },
        }),
      );
    }
    const index = createExtensionIndex(large);
    const bucket = index.ui(
      "plugmatica.target.1",
      "tabs",
      "entity.1.tabs",
      "actions",
    );
    assert.ok(bucket.length > 0);
    assert.ok(
      bucket.length < large.length / 100,
      "large-fixture lookup should resolve a narrow bucket",
    );
  }
});
