import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compilePluginSource } from "./analyze";
import { validateWorkflowNodeDefinitions } from "../workflow-nodes";
import { materializeGeneratedFrontendManifest } from "../manifest";
import type { PluginManifestLike } from "../types";

vitestTest("compiler — workflow-node contracts", async () => {
  function fixture(source: string, test: (dir: string) => void): void {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-workflow-node-dx3-"),
    );
    try {
      fs.mkdirSync(path.join(dir, "nodes"), { recursive: true });
      fs.writeFileSync(path.join(dir, "nodes", "List.tsx"), source);
      test(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const source = `
import { defineWorkflowNode } from "@plugmatica/plugin-sdk";
export default defineWorkflowNode({
  nodeType: "plugmatica.fixture:action:list",
  module: "./nodes/List",
  catalog: {
    titleKey: "workflow.list.title",
    descriptionKey: "workflow.list.description",
    icon: "FolderOpen",
  },
  editableFields: ["path", "filters.name"],
  contractVersion: 2,
  loadEditor: () => import("./ListEditor"),
  loadPresentation: () => import("./ListSummary"),
});
`;

  const backend = {
    workflowNodes: [
      {
        nodeType: "plugmatica.fixture:action:list",
        kind: "action",
        contractVersion: 2,
        resourceBindings: [{ configPath: "connection" }],
        configSchema: null,
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string" },
            filters: {
              type: "object",
              properties: { name: { type: "string" } },
            },
            connection: {
              type: "object",
              properties: { id: { type: "string" } },
            },
            token: { type: "string", writeOnly: true },
            generated: { type: "string", "x-plugmatica-generated": true },
            options: {
              type: "object",
              properties: {
                secret: { type: "string", "x-plugmatica-secret": true },
              },
            },
          },
        },
      },
    ],
  };

  fixture(source, (dir) => {
    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.equal(compiled.sdkDefinitions.length, 1);
    assert.deepEqual(compiled.sdkDefinitions[0]?.workflowNode, {
      nodeType: "plugmatica.fixture:action:list",
      points: ["catalog", "editor", "presentation"],
      editableFields: ["path", "filters.name"],
      catalogKeys: ["workflow.list.title", "workflow.list.description"],
      contractVersion: 2,
    });
    assert.deepEqual(
      compiled.contributions.map((c) =>
        c.kind === "ui" ? c.target.point : "other",
      ),
      ["catalog", "editor", "presentation"],
    );
    assert.ok(compiled.contributions.every((c) => c.module === "./nodes/List"));
    assert.ok(
      compiled.contributions.every(
        (c) => c.contract.id === "plugmatica.workflow.node.host",
      ),
    );
    assert.ok(
      compiled.contributions.every(
        (c) =>
          JSON.stringify(c.metadata) ===
          JSON.stringify({
            workflowNode: { nodeType: "plugmatica.fixture:action:list" },
          }),
      ),
    );
    const sourceManifest: PluginManifestLike = {
      key: "plugmatica.fixture",
      version: "0.1.0",
      frontend: {
        entryPoint: "frontend/remoteEntry.js",
        moduleName: "plugmatica_fixture",
        exposes: ["./nodes/List"],
        styles: [] as string[],
      },
    };
    const generated = materializeGeneratedFrontendManifest(
      sourceManifest,
      compiled,
    );
    const frontend = generated.frontend;
    if (!frontend)
      throw new Error("Workflow node fixture must generate a frontend facet");
    assert.equal(frontend.extensions?.length, 3);
    assert.ok(
      frontend.extensions?.every(
        (c) =>
          JSON.stringify(c.metadata) ===
          JSON.stringify({
            workflowNode: { nodeType: "plugmatica.fixture:action:list" },
          }),
      ),
    );
    assert.deepEqual(
      frontend.extensions?.map((c) => c.key),
      ["nodes-list-catalog", "nodes-list-editor", "nodes-list-presentation"],
    );
    assert.deepEqual(
      frontend.extensions?.map((c) => {
        if (!("point" in c.target))
          throw new Error(`Workflow node '${c.key}' must target a point`);
        return c.target.point;
      }),
      ["catalog", "editor", "presentation"],
    );
    assert.deepEqual(compiled.currentExtensionContract.surfaces, []);
    assert.deepEqual(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: backend,
        localeMessages: {
          "workflow.list.title": "List files",
          "workflow.list.description": "List remote files",
        },
      }),
      [],
    );
    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
      }).some(
        (issue) => issue.code === "workflow_node_backend_descriptor_required",
      ),
    );
    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.foreign",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: backend,
      }).some((issue) => issue.code === "workflow_node_foreign_owner"),
    );
    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: backend,
        localeMessages: {},
      }).some(
        (issue) => issue.code === "workflow_node_catalog_message_missing",
      ),
    );
    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: { workflowNodes: [] },
      }).some((issue) => issue.code === "workflow_node_missing_backend_action"),
    );
    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: {
          workflowNodes: [{ ...backend.workflowNodes[0], contractVersion: 3 }],
        },
      }).some(
        (issue) => issue.code === "workflow_node_contract_version_mismatch",
      ),
    );

    assert.ok(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: compiled.sdkDefinitions,
        backendDescriptor: backend,
      }).some((issue) => issue.code === "workflow_node_locale_required"),
    );

    const checkPath = (p: string) =>
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        backendDescriptor: backend,
        localeMessages: {
          "workflow.list.title": "List files",
          "workflow.list.description": "List remote files",
        },
        definitions: [
          {
            ...compiled.sdkDefinitions[0]!,
            workflowNode: {
              ...compiled.sdkDefinitions[0]!.workflowNode!,
              editableFields: [p],
            },
          },
        ],
      });
    assert.equal(
      checkPath("connection.id")[0]?.code,
      "workflow_node_resource_field",
    );
    assert.equal(
      checkPath("token")[0]?.code,
      "workflow_node_unknown_or_protected_field",
    );
    assert.equal(
      checkPath("generated")[0]?.code,
      "workflow_node_unknown_or_protected_field",
    );
    assert.equal(
      checkPath("options.secret")[0]?.code,
      "workflow_node_unknown_or_protected_field",
    );
    assert.equal(
      checkPath("notInBackend")[0]?.code,
      "workflow_node_unknown_or_protected_field",
    );
    assert.equal(
      checkPath("__proto__.evil")[0]?.code,
      "workflow_node_unknown_or_protected_field",
    );
    assert.deepEqual(checkPath("filters.name"), []);
  });

  fixture(
    source.replace(
      '"plugmatica.fixture:action:list"',
      '"plugmatica.fixture:action:missing"',
    ),
    (dir) => {
      const parsed = compilePluginSource(dir);
      assert.equal(parsed.contributions.length, 3);
      assert.equal(
        validateWorkflowNodeDefinitions({
          pluginKey: "plugmatica.fixture",
          definitions: parsed.sdkDefinitions,
          backendDescriptor: backend,
        })[0]?.code,
        "workflow_node_missing_backend_action",
      );
    },
  );

  for (const [value, expected] of [
    [
      source.replace('"plugmatica.fixture:action:list"', "nameFromApi"),
      "invalid_workflow_node_type",
    ],
    [
      source.replace('"./nodes/List"', "getModule()"),
      "invalid_workflow_node_module",
    ],
    [
      source.replace('"workflow.list.title"', "getTitle()"),
      "invalid_workflow_catalog_key",
    ],
    [
      source.replace(
        '["path", "filters.name"]',
        '["connection.id", "connection.id"]',
      ),
      "invalid_workflow_node_fields",
    ],
    [
      source.replace("contractVersion: 2", "contractVersion: Math.random()"),
      "invalid_workflow_contract_version",
    ],
    [
      source.replace(
        'loadEditor: () => import("./ListEditor"),',
        'loadEditor: () => import("./ListEditor"), editor: () => null,',
      ),
      "ambiguous_workflow_editor",
    ],
    [
      source.replace("  catalog: {", "  ...dynamicValues,\n  catalog: {"),
      "workflow_node_dynamic_spread",
    ],
  ] as const) {
    fixture(value, (dir) => {
      const parsed = compilePluginSource(dir);
      assert.ok(
        parsed.issues.some((issue) => issue.code === expected),
        `${expected}: ${JSON.stringify(parsed.issues)}`,
      );
    });
  }

  fixture(
    source +
      '\nexport const repeated = defineWorkflowNode({nodeType: "plugmatica.fixture:action:list", module: "./nodes/Second", editor: () => null});',
    (dir) => {
      const parsed = compilePluginSource(dir);
      assert.ok(
        parsed.issues.some(
          (issue) => issue.code === "duplicate_workflow_node_definition",
        ),
      );
    },
  );

  // Backend-only source remains valid: never require a frontend facet.
  fixture("export default function Empty() { return null; }", (dir) => {
    const parsed = compilePluginSource(dir);
    assert.deepEqual(parsed.issues, []);
    assert.deepEqual(parsed.contributions, []);
    assert.deepEqual(
      validateWorkflowNodeDefinitions({
        pluginKey: "plugmatica.fixture",
        definitions: parsed.sdkDefinitions,
      }),
      [],
    );
  });

  console.log("Workflow DX3 compiler/descriptor contract checks passed");

  // DX6a: scan the real independent full-stack example, not only compiler-generated
  // in-memory source. The backend descriptor fixture mirrors the author-owned
  // executable inputs; the actual built Rust descriptor is checked at package time.
  const exampleRoots = ["../../../../../../examples", "../../../../../examples"]
    .map((relative) =>
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), relative),
    )
    .filter((root) => fs.existsSync(path.join(root, "starter-registry.json")));
  assert.equal(
    exampleRoots.length,
    1,
    "Expected exactly one canonical starter registry in the integrated or SDK owner layout",
  );
  const exampleRoot = path.join(
    exampleRoots[0]!,
    "full-stack/workflow-node-plugin",
  );
  const realExample = compilePluginSource(
    path.join(exampleRoot, "frontend/src"),
  );
  assert.deepEqual(realExample.issues, []);
  assert.equal(realExample.sdkDefinitions.length, 1);
  assert.deepEqual(
    realExample.sdkDefinitions[0]?.workflowNode?.editableFields,
    ["prefix", "name"],
  );
  assert.deepEqual(
    realExample.contributions.map((c) =>
      c.kind === "ui" ? c.target.point : "other",
    ),
    ["catalog", "editor", "presentation"],
  );
  const exampleMessages = JSON.parse(
    fs.readFileSync(path.join(exampleRoot, "frontend/i18n/en-GB.json"), "utf8"),
  );
  assert.deepEqual(
    validateWorkflowNodeDefinitions({
      pluginKey: "example.workflow-node",
      definitions: realExample.sdkDefinitions,
      backendDescriptor: {
        workflowNodes: [
          {
            nodeType: "example.workflow-node:action:format-label",
            kind: "action",
            contractVersion: 1,
            resourceBindings: [],
            inputSchema: {
              type: "object",
              properties: {
                prefix: { type: "string" },
                name: { type: "string" },
              },
            },
          },
        ],
      },
      localeMessages: exampleMessages,
    }),
    [],
  );
});
