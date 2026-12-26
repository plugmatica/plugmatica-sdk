import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import { validateExtensionDependencyGraph } from "../graph";
import type { EcosystemPluginManifest } from "../graph/types";
import { formatPluginInspection, type PluginInspection } from "./inspect";

vitestTest("inspection — inspect contracts", async () => {
  const broken: EcosystemPluginManifest = {
    key: "fixture.consumer",
    version: "1.0.0",
    dependencies: { plugins: [] },
    frontend: {
      exposes: [],
      extensionSurfaces: [],
      extensionEvents: [],
      extensionProviders: [],
      extensions: [
        {
          kind: "ui",
          key: "related",
          module: "./RelatedTab",
          order: 10,
          target: {
            plugin: "fixture.consumer",
            surface: "tabs",
            key: "fixture.related",
            point: "items",
          },
          contract: { id: "fixture.tabs", version: "1.0.0" },
        },
      ],
    },
  };

  function rendered(manifest: EcosystemPluginManifest) {
    const validation = validateExtensionDependencyGraph([manifest], {
      partial: true,
    });
    // The renderer consumes these summary/validation fields; the compiler owns
    // the other PluginInspection fields in actual CLI invocations.
    const inspection = {
      pluginId: manifest.key,
      summary: {
        sourceFiles: 1,
        semanticNodes: 0,
        surfaces: 0,
        events: 0,
        providers: 0,
        contributions: 1,
        dependencies: 0,
        exposedModules: manifest.frontend?.exposes?.length ?? 0,
      },
      graphValidation: validation,
    } as PluginInspection;
    return { validation, text: formatPluginInspection(inspection) };
  }

  const failing = rendered(broken);
  assert.ok(
    failing.validation.issues.some(
      (issue) => issue.code === "unexposed_extension_module",
    ),
  );
  assert.ok(
    failing.validation.issues.some(
      (issue) => issue.code === "missing_target_surface",
    ),
  );
  assert.match(failing.text, /ERROR \[unexposed_extension_module\]/);
  assert.match(
    failing.text,
    /Fix: Add the referenced module specifier to frontend\.exposes/,
  );
  assert.match(
    failing.text,
    /Fix: Compare the target plugin's declared extensionSurfaces/,
  );
  assert.ok(
    failing.validation.issues.every((issue) => !("repair" in issue)),
    "no structured output schema change",
  );

  const fixed: EcosystemPluginManifest = {
    ...broken,
    frontend: {
      ...broken.frontend!,
      exposes: ["./RelatedTab"],
      extensionSurfaces: [
        {
          surface: "tabs",
          key: "fixture.related",
          contract: { id: "fixture.tabs", version: "1.0.0" },
          points: [{ key: "items", multiple: true }],
          operations: [],
        },
      ],
    },
  };
  const passing = rendered(fixed);
  assert.deepEqual(passing.validation.issues, []);
  assert.match(passing.text, /Graph validation: OK/);
  assert.doesNotMatch(passing.text, /Fix:/);
});
