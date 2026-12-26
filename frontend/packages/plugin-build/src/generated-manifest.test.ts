import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_VERSION,
  standardSurfaceDefinition,
} from "@plugmatica/core-sdk";

import { contractFromManifestPayload } from "./compatibility/contract";
import {
  generatePluginManifest,
  PluginManifestGenerationError,
  synthesizeWorkflowEventTriggers,
  workflowEventContractFingerprint,
} from "./generate";
import type { PluginManifestLike } from "./types";

vitestTest("generated-manifest contracts", async () => {
  {
    const createdEvent = {
      key: "customer.created",
      access: { visibility: "public", capability: null, requiredScope: null },
      title: "Customer created",
      description: "Raised after commit",
      payloadSchema: {
        type: "object",
        properties: { customerPid: { type: "string" } },
        required: ["customerPid"],
        additionalProperties: false,
      },
      contractVersion: 1,
      contractFingerprint: "",
      workflow: {
        triggerable: true,
        publishable: false,
        requiredScopes: ["customer.read"],
      },
    };
    createdEvent.contractFingerprint =
      workflowEventContractFingerprint(createdEvent);
    const fingerprint = createdEvent.contractFingerprint;
    const triggers = synthesizeWorkflowEventTriggers("plugmatica.customer", {
      events: [
        createdEvent,
        {
          key: "customer.internal",
          title: "Internal",
          payloadSchema: {},
          contractVersion: 1,
          contractFingerprint: "b".repeat(64),
          workflow: {
            triggerable: false,
            publishable: false,
            requiredScopes: [],
          },
        },
      ],
    });
    assert.equal(triggers.length, 1);
    assert.deepEqual(triggers[0], {
      nodeType: "plugmatica.customer:trigger:event.customer.created",
      title: "Customer created",
      description: "Raised after commit",
      category: "Triggers",
      icon: "Zap",
      kind: "trigger",
      configSchema: { type: "object", additionalProperties: false },
      inputSchema: null,
      outputSchema: {
        type: "object",
        properties: { customerPid: { type: "string" } },
        required: ["customerPid"],
        additionalProperties: false,
      },
      requiredScopes: ["customer.read"],
      trigger: { kind: "event", event: "customer.created" },
      idempotency: "at_most_once",
      contractVersion: 1,
      contractFingerprint: fingerprint,
      deprecated: false,
    });
  }

  function project(): {
    root: string;
    sourceDir: string;
    manifestPath: string;
    outputPath: string;
  } {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-generated-manifest-"),
    );
    const sourceDir = path.join(root, "frontend", "src");
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceDir, "CustomerPage.tsx"),
      `import { Card, Form, Button } from "@plugmatica/ui-kit";\n` +
        `import { defineActions, usePluginI18n } from "@plugmatica/plugin-sdk";\n` +
        `const actions = defineActions({ save: async () => undefined });\n` +
        `export function CustomerPage() {\n` +
        `  const { t } = usePluginI18n();\n` +
        `  return <Card extension="detail"><Form extension="form"><Form.Input name="email" />` +
        `<Button action={actions.save}>{t("actions.save")}</Button></Form></Card>;\n` +
        `}\n`,
    );

    const i18nDir = path.join(root, "frontend", "i18n");
    fs.mkdirSync(i18nDir, { recursive: true });
    fs.writeFileSync(
      path.join(i18nDir, "en-GB.json"),
      `${JSON.stringify({ "actions.save": "Save" }, null, 2)}\n`,
    );

    const manifestPath = path.join(root, "manifest.source.json");
    const outputPath = path.join(root, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      `${JSON.stringify(
        {
          key: "plugmatica.customer",
          version: "1.2.3",
          frontend: {
            entryPoint: "frontend/remoteEntry.js",
            moduleName: "plugmatica_customer",
            exposes: [],
            styles: [],
            // Deliberately no standard extension arrays: compiler owns them.
            extensionEvents: [
              {
                key: "customer.saved",
                contract: { id: "plugmatica.customer.saved", version: "1.0.0" },
                multiple: true,
              },
            ],
            extensionProviders: [
              {
                key: "customer.avatar",
                contract: {
                  id: "plugmatica.customer.avatar",
                  version: "1.0.0",
                },
                multiple: true,
              },
            ],
          },
        },
        null,
        2,
      )}\n`,
    );

    return { root, sourceDir, manifestPath, outputPath };
  }

  {
    const value = project();
    try {
      const first = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: value.outputPath,
        targets: { emit: false },
        devtools: { emit: true },
      });

      assert.ok(first.manifest.frontend?.extensionSurfaces?.length);
      const formSurface = first.manifest.frontend?.extensionSurfaces?.find(
        (surface) =>
          surface.surface === "form" && surface.key === "detail.form",
      );
      assert.deepEqual(formSurface?.operations, ["submit", "reset"]);
      assert.ok(formSurface?.points.some((point) => point.key === "fields"));
      const actionSurface = first.manifest.frontend?.extensionSurfaces?.find(
        (surface) =>
          surface.surface === "action" && surface.key === "detail.form.save",
      );
      assert.deepEqual(actionSurface?.operations, ["click"]);
      assert.deepEqual(first.manifest.frontend?.extensions, []);
      assert.equal(first.manifest.frontend?.extensionEvents?.length, 1);
      assert.equal(first.manifest.frontend?.extensionProviders?.length, 1);
      assert.ok(first.currentExtensionContractPath);
      assert.deepEqual(
        JSON.parse(
          fs.readFileSync(first.currentExtensionContractPath!, "utf8"),
        ),
        first.currentExtensionContract,
      );
      assert.ok(first.devtoolsArtifactPath);
      const devtoolsArtifact = JSON.parse(
        fs.readFileSync(first.devtoolsArtifactPath!, "utf8"),
      );
      assert.equal(devtoolsArtifact.generatedFrom, "current-source");
      assert.equal(devtoolsArtifact.plugin.key, "plugmatica.customer");
      assert.ok(
        devtoolsArtifact.diagnostics.some(
          (diagnostic: { source?: { file?: string } }) =>
            diagnostic.source?.file === "CustomerPage.tsx",
        ),
      );
      const publicContractJson = JSON.stringify(first.currentExtensionContract);
      const publicManifestJson = JSON.stringify(first.manifest);
      assert.equal(publicContractJson.includes("CustomerPage.tsx"), false);
      assert.equal(publicManifestJson.includes("CustomerPage.tsx"), false);

      const packaged = JSON.parse(fs.readFileSync(value.outputPath, "utf8"));
      const extracted = contractFromManifestPayload(packaged);
      assert.deepEqual(extracted.contract, first.currentExtensionContract);
      assert.equal(extracted.pluginId, "plugmatica.customer");
      assert.equal(extracted.pluginVersion, "1.2.3");

      // Historical files may appear/disappear, but current generation cannot use them.
      fs.writeFileSync(
        path.join(value.root, "plugmatica.contract.json"),
        JSON.stringify({ deliberately: "different historical state" }),
      );
      fs.mkdirSync(path.join(value.root, ".plugmatica", "cache"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(value.root, ".plugmatica", "cache", "registry.json"),
        JSON.stringify({ registry: "available" }),
      );

      const secondOutput = path.join(value.root, "manifest.second.json");
      const second = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: secondOutput,
        targets: { emit: false },
        devtools: { emit: true },
      });
      assert.deepEqual(
        second.currentExtensionContract,
        first.currentExtensionContract,
      );
      assert.deepEqual(second.devtoolsArtifact, first.devtoolsArtifact);
      assert.deepEqual(
        JSON.parse(fs.readFileSync(secondOutput, "utf8")),
        JSON.parse(fs.readFileSync(value.outputPath, "utf8")),
      );

      // A normal/package build is diagnostics-off and removes stale source-location data
      // left behind by a previous development build.
      generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: path.join(value.root, "manifest.production.json"),
        targets: { emit: false },
      });
      assert.equal(fs.existsSync(first.devtoolsArtifactPath!), false);
    } finally {
      fs.rmSync(value.root, { recursive: true, force: true });
    }
  }

  // Exercise publication output, not a separate one-off generator project.
  {
    const value = project();
    try {
      const first = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: value.outputPath,
      });
      assert.equal(first.manifest.manifestVersion, PLUGIN_MANIFEST_VERSION);
      assert.equal(first.manifest.protocolVersion, PLUGIN_PROTOCOL_VERSION);
      assert.deepEqual(first.manifest.frontend?.styles, []);
      assert.ok(first.documentationArtifacts?.files);
      for (const [name, expected] of [
        ["extensionApi", "detail.form"],
        ["standardSurfaces", "plugmatica.ui.form"],
        ["targetReference", "plugmatica.customer extension targets"],
      ] as const) {
        const file = first.documentationArtifacts!.files![name];
        assert.ok(fs.readFileSync(file, "utf8").includes(expected), name);
      }
      const repeated = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: path.join(value.root, "manifest.docs-repeat.json"),
        docs: { outputDir: "frontend/generated/docs-repeat" },
      });
      for (const artifact of [
        "extensionApi",
        "targetReference",
        "standardSurfaces",
      ] as const) {
        assert.equal(
          repeated.documentationArtifacts?.[artifact],
          first.documentationArtifacts?.[artifact],
        );
      }

      const authored = JSON.parse(fs.readFileSync(value.manifestPath, "utf8"));
      authored.manifestVersion = PLUGIN_MANIFEST_VERSION;
      authored.protocolVersion = PLUGIN_PROTOCOL_VERSION;
      fs.writeFileSync(value.manifestPath, JSON.stringify(authored));
      assert.throws(
        () =>
          generatePluginManifest({
            sourceDir: value.sourceDir,
            manifestPath: value.manifestPath,
            outputPath: path.join(value.root, "manifest.invalid.json"),
            docs: { emit: false },
          }),
        /must omit manifestVersion/,
      );
    } finally {
      fs.rmSync(value.root, { recursive: true, force: true });
    }
  }

  {
    const value = project();
    try {
      const manifest = JSON.parse(fs.readFileSync(value.manifestPath, "utf8"));
      manifest.frontend.extensionSurfaces = [
        standardSurfaceDefinition("card", "detail"),
      ];
      fs.writeFileSync(
        value.manifestPath,
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
      assert.throws(
        () =>
          generatePluginManifest({
            sourceDir: value.sourceDir,
            manifestPath: value.manifestPath,
            outputPath: value.outputPath,
            targets: { emit: false },
          }),
        /compiler-owned/,
        "manual standard surfaces must not compete with compiler ownership",
      );
    } finally {
      fs.rmSync(value.root, { recursive: true, force: true });
    }
  }

  {
    const value = project();
    try {
      const manifest = JSON.parse(fs.readFileSync(value.manifestPath, "utf8"));
      manifest.frontend.extensionSurfaces = [
        {
          surface: "custom",
          key: "customer.timeline",
          contract: { id: "acme.customer.timeline", version: "1.0.0" },
          points: [{ key: "items", multiple: true }],
          operations: ["refresh"],
        },
      ];
      fs.writeFileSync(
        value.manifestPath,
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
      const result = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: value.outputPath,
        targets: { emit: false },
      });
      assert.ok(
        result.manifest.frontend?.extensionSurfaces?.some(
          (surface) =>
            surface.surface === "custom" && surface.key === "customer.timeline",
        ),
      );
    } finally {
      fs.rmSync(value.root, { recursive: true, force: true });
    }
  }

  {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-headless-manifest-"),
    );
    try {
      const sourceDir = path.join(root, "frontend", "src");
      fs.mkdirSync(sourceDir, { recursive: true });
      const i18nDir = path.join(root, "frontend", "i18n");
      fs.mkdirSync(i18nDir, { recursive: true });
      fs.writeFileSync(
        path.join(i18nDir, "en-GB.json"),
        `${JSON.stringify({ "actions.save": "Save" }, null, 2)}\n`,
      );

      const manifestPath = path.join(root, "manifest.source.json");
      fs.writeFileSync(
        manifestPath,
        `${JSON.stringify(
          {
            key: "plugmatica.headless",
            version: "1.0.0",
            backend: { entryPoint: "backend/plugin.wasm" },
          },
          null,
          2,
        )}\n`,
      );
      const result = generatePluginManifest({
        sourceDir,
        manifestPath,
        outputPath: path.join(root, "manifest.json"),
        targets: { emit: false },
      });
      assert.deepEqual(result.currentExtensionContract, {
        surfaces: [],
        events: [],
        providers: [],
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  {
    const workspace = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-shell-app-dependency-"),
    );
    const customerRoot = path.join(workspace, "plugmatica-customer");
    const reportsRoot = path.join(workspace, "plugmatica-customer-reports");
    const reportsSourceDir = path.join(reportsRoot, "frontend", "src");
    const reportsManifestPath = path.join(reportsRoot, "manifest.source.json");

    try {
      fs.mkdirSync(customerRoot, { recursive: true });
      fs.writeFileSync(
        path.join(customerRoot, "manifest.source.json"),
        `${JSON.stringify(
          {
            key: "plugmatica.customer",
            version: "1.0.0",
            shell: {
              apps: [
                {
                  key: "customers",
                  label: "Customers",
                  path: "/customers",
                  navigation: [],
                },
              ],
              navigation: [],
              pages: [],
            },
          },
          null,
          2,
        )}\n`,
      );

      fs.mkdirSync(reportsSourceDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportsSourceDir, "ReportsPage.tsx"),
        `export function ReportsPage() { return null; }\n`,
      );

      const sourceManifest = {
        key: "plugmatica.customer-reports",
        version: "1.0.0",
        dependencies: {
          plugins: [] as Array<{ key: string; version: string }>,
        },
        shell: {
          apps: [],
          navigation: [
            {
              key: "customer.reports",
              label: "Reports",
              path: "/customers/reports",
              appKey: "customers",
              children: [],
            },
          ],
          pages: [
            {
              key: "customer.reports",
              appKey: "customers",
              path: "/customers/reports",
              module: "./ReportsPage",
            },
          ],
        },
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "plugmatica_customer_reports",
          exposes: ["./ReportsPage"],
        },
      };
      fs.writeFileSync(
        reportsManifestPath,
        `${JSON.stringify(sourceManifest, null, 2)}\n`,
      );

      assert.throws(
        () =>
          generatePluginManifest({
            sourceDir: reportsSourceDir,
            manifestPath: reportsManifestPath,
            outputPath: path.join(reportsRoot, "manifest.json"),
            targets: { emit: false },
            docs: { emit: false },
            currentContract: { emit: false },
          }),
        (error) => {
          assert.ok(error instanceof PluginManifestGenerationError);
          assert.ok(
            error.issues.some(
              (issue) =>
                issue.code === "missing_shell_app_dependency" &&
                issue.message.includes("application 'customers'") &&
                issue.message.includes("owned by 'plugmatica.customer'") &&
                issue.message.includes("shell page 'customer.reports'") &&
                issue.message.includes("shell navigation 'customer.reports'"),
            ),
          );
          return true;
        },
        "cross-plugin shell contributions must fail before packaging when the app owner dependency is missing",
      );

      sourceManifest.dependencies.plugins = [
        { key: "plugmatica.customer", version: "1.0.0" },
      ];
      fs.writeFileSync(
        reportsManifestPath,
        `${JSON.stringify(sourceManifest, null, 2)}\n`,
      );

      const generated = generatePluginManifest({
        sourceDir: reportsSourceDir,
        manifestPath: reportsManifestPath,
        outputPath: path.join(reportsRoot, "manifest.json"),
        targets: { emit: false },
        docs: { emit: false },
        currentContract: { emit: false },
      });
      assert.equal(
        generated.issues.some(
          (issue) => issue.code === "missing_shell_app_dependency",
        ),
        false,
      );

      sourceManifest.dependencies.plugins = [];
      sourceManifest.shell.pages[0] = {
        key: "customer.reports",
        appTarget: { key: "customers", required: true },
        path: "/customers/reports",
        module: "./ReportsPage",
      } as any;
      sourceManifest.shell.navigation[0] = {
        key: "customer.reports",
        label: "Reports",
        path: "/customers/reports",
        appTarget: { key: "customers", required: true },
        children: [],
      } as any;
      fs.writeFileSync(
        reportsManifestPath,
        `${JSON.stringify(sourceManifest, null, 2)}\n`,
      );

      // The generator reads JSON at runtime. Describe the expected shell projection
      // here so the test checks the generated appTarget contract without `any`.
      const capabilityTargeted = generatePluginManifest<
        PluginManifestLike & {
          shell?: {
            pages?: Array<{ appTarget?: { key: string; required?: boolean } }>;
            navigation?: Array<{
              appTarget?: { key: string; required?: boolean };
            }>;
          };
        }
      >({
        sourceDir: reportsSourceDir,
        manifestPath: reportsManifestPath,
        outputPath: path.join(reportsRoot, "manifest.json"),
        targets: { emit: false },
        docs: { emit: false },
        currentContract: { emit: false },
      });
      assert.equal(
        capabilityTargeted.issues.some(
          (issue) => issue.code === "missing_shell_app_dependency",
        ),
        false,
        "appTarget shell contributions must not require the concrete owner plugin dependency",
      );
      assert.deepEqual(
        capabilityTargeted.manifest.shell?.pages?.[0]?.appTarget,
        { key: "customers", required: true },
        "generated manifests must preserve the provider-independent page target",
      );
      assert.deepEqual(
        capabilityTargeted.manifest.shell?.navigation?.[0]?.appTarget,
        { key: "customers", required: true },
        "generated manifests must preserve the provider-independent navigation target",
      );
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }

  console.log("Generated manifest Slice 08 tests passed");
});
