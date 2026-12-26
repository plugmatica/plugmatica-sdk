import { expect, test as vitestTest } from "vitest";
import { standardSurfaceDefinition } from "@plugmatica/core-sdk";

import {
  mergeGeneratedSurfaces,
  normalizeStandardSurfaceContracts,
} from "./manifest";
import type { PluginManifestLike } from "./types";

vitestTest("standard-contracts contracts", async () => {
  function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }

  function equal(actual: unknown, expected: unknown, message: string): void {
    if (actual !== expected) {
      throw new Error(
        `${message}: expected ${String(expected)}, received ${String(actual)}`,
      );
    }
  }

  function throws(
    execute: () => unknown,
    includes: string,
    message: string,
  ): void {
    expect(execute, message).toThrow(includes);
  }

  function manifest(frontend: Record<string, unknown>): PluginManifestLike {
    return {
      key: "example.plugin",
      frontend: frontend as PluginManifestLike["frontend"],
    };
  }

  const tabsA = standardSurfaceDefinition("tabs", "customer.detail.tabs");
  const tabsB = standardSurfaceDefinition("tabs", "orders.detail.tabs");
  assert(tabsA.key !== tabsB.key, "instance key must be independent");
  equal(
    tabsA.contract.id,
    tabsB.contract.id,
    "standard contract family must be shared",
  );

  const normalized = normalizeStandardSurfaceContracts(
    manifest({
      extensionSurfaces: [],
      extensions: [
        {
          kind: "ui",
          key: "customer-tab",
          target: {
            plugin: "plugmatica.customer",
            surface: "tabs",
            key: "customer.detail.tabs",
            point: "items",
          },
          module: "./CustomerTab",
          order: 100,
        },
        {
          kind: "operation_hook",
          key: "before-save",
          target: {
            plugin: "plugmatica.customer",
            surface: "action",
            key: "customer.detail.form.save",
            operation: "click",
          },
          phases: ["before"],
          module: "./BeforeSave",
          order: 100,
        },
      ],
    }),
  );
  const extensions = normalized.frontend?.extensions as Array<
    Record<string, any>
  >;
  equal(
    extensions[0]?.contract?.id,
    "plugmatica.ui.tabs",
    "Tabs requirement injected",
  );
  equal(
    extensions[0]?.contract?.version,
    "^1.0.0",
    "Tabs compatible version injected",
  );
  equal(
    extensions[1]?.contract?.id,
    "plugmatica.ui.action",
    "Button requirement injected",
  );

  throws(
    () =>
      normalizeStandardSurfaceContracts(
        manifest({
          extensionSurfaces: [
            {
              ...tabsA,
              contract: { id: "plugmatica.customer.tabs", version: "1.0.0" },
            },
          ],
        }),
      ),
    "must provide canonical contract",
    "plugin-specific standard contract copy",
  );

  throws(
    () =>
      normalizeStandardSurfaceContracts(
        manifest({
          extensionSurfaces: [],
          extensions: [
            {
              kind: "ui",
              key: "bad-point",
              target: {
                plugin: "plugmatica.customer",
                surface: "tabs",
                key: "customer.detail.tabs",
                point: "customer-specific-items",
              },
              module: "./Bad",
              contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
            },
          ],
        }),
      ),
    "targets unknown point",
    "standard point vocabulary",
  );

  throws(
    () =>
      normalizeStandardSurfaceContracts(
        manifest({
          extensionSurfaces: [],
          extensions: [
            {
              kind: "operation_hook",
              key: "bad-operation",
              target: {
                plugin: "plugmatica.customer",
                surface: "tabs",
                key: "customer.detail.tabs",
                operation: "switch-tab",
              },
              phases: ["before"],
              module: "./Bad",
            },
          ],
        }),
      ),
    "targets unknown operation",
    "standard operation vocabulary",
  );

  throws(
    () =>
      normalizeStandardSurfaceContracts(
        manifest({
          extensionSurfaces: [],
          extensions: [
            {
              kind: "ui",
              key: "wrong-contract",
              target: {
                plugin: "plugmatica.customer",
                surface: "tabs",
                key: "customer.detail.tabs",
                point: "items",
              },
              module: "./Wrong",
              contract: { id: "plugmatica.customer.tabs", version: "^1.0.0" },
            },
          ],
        }),
      ),
    "must use 'plugmatica.ui.tabs'",
    "standard target contract identity",
  );

  // A custom-named surface cannot masquerade as a copied built-in Card contract.
  const standardCard = standardSurfaceDefinition("card", "customer.summary");
  throws(
    () =>
      normalizeStandardSurfaceContracts(
        manifest({
          extensionSurfaces: [
            {
              surface: "custom",
              key: "customer.private-card-copy",
              contract: { id: "example.private-card", version: "1.0.0" },
              points: standardCard.points.map(({ key, multiple }) => ({
                key,
                multiple,
              })),
              operations: [...standardCard.operations],
            },
          ],
        }),
      ),
    "duplicates the points/operations of Plugmatica's standard 'card' contract",
    "copied standard contract disguised as custom",
  );

  const custom = normalizeStandardSurfaceContracts(
    manifest({
      extensionSurfaces: [
        {
          key: "customer.detail.timeline",
          surface: "custom",
          contract: { id: "acme.customer.timeline", version: "1.0.0" },
          points: [{ key: "items", multiple: true }],
          operations: ["reload"],
        },
      ],
    }),
  );
  equal(
    custom.frontend?.extensionSurfaces?.[0]?.contract.id,
    "acme.customer.timeline",
    "custom contract escape hatch",
  );

  throws(
    () =>
      mergeGeneratedSurfaces(manifest({ extensionSurfaces: [tabsA] }), [tabsA]),
    "duplicates a generated UI-kit surface",
    "manual/generated standard duplicate",
  );
});
