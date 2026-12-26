import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  auditFrontendPackageBoundaries,
  auditRepositoryPluginAuthoringBoundaries,
} from "./audit";

vitestTest("boundaries — boundaries contracts", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const frontendRoot = path.resolve(here, "../../../..");
  const current = auditFrontendPackageBoundaries(frontendRoot);
  assert.deepEqual(
    current.issues,
    [],
    current.issues.map((issue) => issue.message).join("\n"),
  );

  const siblingPluginFixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-sibling-plugin-boundary-"),
  );
  for (const [directory, packageName] of [
    ["provider", "@acme/provider"],
    ["consumer", "@acme/consumer"],
  ] as const) {
    fs.mkdirSync(
      path.join(siblingPluginFixture, "plugins", directory, "frontend", "src"),
      { recursive: true },
    );
    fs.writeFileSync(
      path.join(
        siblingPluginFixture,
        "plugins",
        directory,
        "frontend",
        "package.json",
      ),
      JSON.stringify({
        name: packageName,
        dependencies:
          directory === "consumer" ? { "@acme/provider": "1.0.0" } : {},
      }),
    );
  }
  fs.writeFileSync(
    path.join(
      siblingPluginFixture,
      "plugins",
      "consumer",
      "frontend",
      "src",
      "Extension.ts",
    ),
    [
      'import { targets } from "@acme/provider/extensions";',
      'export const target = { __pmTarget: "ui", ...targets };',
    ].join("\n"),
  );
  const siblingPluginAudit =
    auditRepositoryPluginAuthoringBoundaries(siblingPluginFixture);
  assert.ok(
    siblingPluginAudit.issues.some(
      (issue) => issue.code === "sibling_plugin_frontend_dependency",
    ),
  );
  assert.ok(
    siblingPluginAudit.issues.some(
      (issue) => issue.code === "handwritten_extension_target_token",
    ),
  );
  fs.rmSync(siblingPluginFixture, { recursive: true, force: true });

  const fixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-boundaries-"),
  );
  fs.mkdirSync(path.join(fixture, "packages/ui-kit/src"), { recursive: true });
  fs.writeFileSync(
    path.join(fixture, "packages/ui-kit/package.json"),
    JSON.stringify({
      name: "@plugmatica/ui-kit",
      dependencies: { "@plugmatica/plugin-sdk": "workspace:*" },
    }),
  );
  fs.writeFileSync(
    path.join(fixture, "packages/ui-kit/src/leak.ts"),
    'import { x } from "runtime-shell/internal";\nexport { x };\n',
  );
  const invalid = auditFrontendPackageBoundaries(fixture);
  assert.ok(
    invalid.issues.some(
      (issue) => issue.code === "forbidden_internal_dependency",
    ),
  );
  assert.ok(
    invalid.issues.some((issue) => issue.code === "runtime_shell_leak"),
  );

  const networkingFixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-network-boundary-"),
  );
  fs.mkdirSync(path.join(networkingFixture, "packages/plugin-sdk/src"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(networkingFixture, "packages/plugin-sdk/package.json"),
    JSON.stringify({
      name: "@plugmatica/plugin-sdk",
      dependencies: { "@plugmatica/api-client": "0.0.0" },
    }),
  );
  fs.writeFileSync(
    path.join(networkingFixture, "packages/plugin-sdk/src/types-only.ts"),
    'import type { ScopedApiClient } from "@plugmatica/api-client";\nexport type Api = ScopedApiClient;\n',
  );
  assert.ok(
    auditFrontendPackageBoundaries(networkingFixture).issues.some(
      (issue) => issue.code === "forbidden_internal_dependency",
    ),
    "plugin-sdk owns its public network capability types and must not leak api-client even through declarations",
  );
  fs.rmSync(networkingFixture, { recursive: true, force: true });

  const devtoolsFixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-devtools-boundary-"),
  );
  fs.mkdirSync(path.join(devtoolsFixture, "packages/plugin-devtools/src"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(devtoolsFixture, "packages/plugin-devtools/package.json"),
    JSON.stringify({
      name: "@plugmatica/plugin-devtools",
      dependencies: {
        "@plugmatica/plugin-sdk": "workspace:*",
        "@plugmatica/ui-kit": "workspace:*",
      },
    }),
  );
  fs.writeFileSync(
    path.join(
      devtoolsFixture,
      "packages/plugin-devtools/src/PluginDevtools.tsx",
    ),
    'import { Button } from "@plugmatica/ui-kit";\nexport const DevtoolsButton = Button;\n',
  );
  assert.deepEqual(
    auditFrontendPackageBoundaries(devtoolsFixture).issues,
    [],
    "plugin-devtools is host/internal UI and may compose the shared UI-kit",
  );
  fs.rmSync(devtoolsFixture, { recursive: true, force: true });

  const consumerFixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-consumer-boundary-"),
  );
  fs.mkdirSync(
    path.join(
      consumerFixture,
      "packages/ui-kit/scripts/release/consumer-fixture/src",
    ),
    { recursive: true },
  );
  fs.writeFileSync(
    path.join(consumerFixture, "packages/ui-kit/package.json"),
    JSON.stringify({ name: "@plugmatica/ui-kit" }),
  );
  fs.writeFileSync(
    path.join(
      consumerFixture,
      "packages/ui-kit/scripts/release/consumer-fixture/src/integration.test.tsx",
    ),
    [
      'import { usePluginContext } from "@plugmatica/plugin-sdk";',
      'import { renderPlugin } from "@plugmatica/plugin-testing";',
      "export const consumer = { usePluginContext, renderPlugin };",
    ].join("\n"),
  );
  assert.deepEqual(
    auditFrontendPackageBoundaries(consumerFixture).issues,
    [],
    "detached release consumer fixtures must not inherit the owning package dependency policy",
  );
  fs.rmSync(consumerFixture, { recursive: true, force: true });

  const pluginFixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-plugin-boundary-"),
  );
  fs.mkdirSync(
    path.join(
      pluginFixture,
      "packages/plugin-build/test-fixtures/external/src",
    ),
    { recursive: true },
  );
  fs.writeFileSync(
    path.join(pluginFixture, "packages/plugin-build/package.json"),
    JSON.stringify({ name: "@plugmatica/plugin-build" }),
  );
  fs.writeFileSync(
    path.join(
      pluginFixture,
      "packages/plugin-build/test-fixtures/external/src/Page.tsx",
    ),
    [
      'import { ExtensionHost } from "@plugmatica/plugin-sdk/host";',
      'import type { ApiClient } from "@plugmatica/api-client";',
      'import { UiExtensionRuntimeProvider } from "@plugmatica/ui-kit";',
      'import { useUiExtensionRuntime } from "@plugmatica/ui-kit/host";',
      'import { useSemanticExtension } from "@plugmatica/ui-kit/semantic";',
      "export const Page = ExtensionHost;",
      "export const Provider = UiExtensionRuntimeProvider;",
      "export const HostRuntime = useUiExtensionRuntime;",
      "export const CompanionRuntime = useSemanticExtension;",
    ].join("\n"),
  );
  const pluginInvalid = auditFrontendPackageBoundaries(pluginFixture);
  assert.ok(
    pluginInvalid.issues.filter(
      (issue) => issue.code === "plugin_host_internal_import",
    ).length >= 5,
  );
  fs.rmSync(pluginFixture, { recursive: true, force: true });

  console.log("package boundary tests passed");
});

vitestTest(
  "UI cannot regain a Core dependency through type-only imports or peers",
  () => {
    const fixture = fs.mkdtempSync(
      path.join(os.tmpdir(), "ui-semantic-boundary-"),
    );
    try {
      fs.mkdirSync(path.join(fixture, "packages/ui-kit/src"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(fixture, "packages/ui-kit/package.json"),
        JSON.stringify({
          name: "@plugmatica/ui-kit",
          peerDependencies: { "@plugmatica/core-sdk": "^0.1.0" },
        }),
      );
      fs.writeFileSync(
        path.join(fixture, "packages/ui-kit/src/leak.ts"),
        'import type { PluginKey } from "@plugmatica/core-sdk";\nexport type Key = PluginKey;\n',
      );
      const issues = auditFrontendPackageBoundaries(fixture).issues;
      assert.equal(
        issues.filter((issue) => issue.code === "forbidden_internal_dependency")
          .length,
        2,
      );
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  },
);

vitestTest(
  "canonical semantic contracts cannot import historical SDK state",
  () => {
    const fixture = fs.mkdtempSync(
      path.join(os.tmpdir(), "semantic-owner-boundary-"),
    );
    try {
      fs.mkdirSync(
        path.join(fixture, "packages/semantic-contracts/src/extensions"),
        { recursive: true },
      );
      fs.writeFileSync(
        path.join(fixture, "packages/semantic-contracts/package.json"),
        JSON.stringify({
          name: "@plugmatica/semantic-contracts",
          dependencies: {},
        }),
      );
      fs.writeFileSync(
        path.join(
          fixture,
          "packages/semantic-contracts/src/extensions/identity.ts",
        ),
        'import type { PluginKey } from "@plugmatica/core-sdk";\nimport { baseline } from "./baseline";\n',
      );
      const issues = auditFrontendPackageBoundaries(fixture).issues;
      assert.ok(
        issues.some((issue) => issue.code === "forbidden_internal_dependency"),
      );
      assert.ok(issues.some((issue) => issue.code === "identity_history_leak"));
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  },
);
