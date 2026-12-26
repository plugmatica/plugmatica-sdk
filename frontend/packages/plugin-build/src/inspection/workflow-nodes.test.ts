import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";

import {
  inspectWorkflowNodePackage,
  formatWorkflowNodePackageInspection,
} from "./workflow-nodes";
import {
  projectBackendManifest,
  workflowActionContractFingerprint,
  workflowEventContractFingerprint,
} from "../backend-manifest.mjs";

// These fixtures intentionally mutate valid JSON into malformed package metadata;
// the serialized manifest is therefore deliberately dynamic, not a production type.
type FixtureManifest = Record<string, any>;
const tempRoots = new Set<string>();
afterEach(() => {
  for (const tempRoot of tempRoots)
    fs.rmSync(tempRoot, { recursive: true, force: true });
  tempRoots.clear();
});

const NODE = "example.fixture:action:format-label";
const MODULE = "./nodes/FormatLabel";
function createPackage() {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-workflow-inspect-"),
  );
  tempRoots.add(root);
  const node = {
    nodeType: NODE,
    kind: "action",
    title: "Format label",
    category: "Text",
    configSchema: { type: "object" },
    inputSchema: { type: "object" },
    outputSchema: { type: "object" },
    requiredScopes: [],
    resourceBindings: [],
    executor: { kind: "command", command: "labels.format" },
    idempotency: "at_most_once",
    retryPolicy: {
      maxAttempts: 1,
      initialBackoffSeconds: 1,
      maxBackoffSeconds: 1,
    },
    contractVersion: 1,
    contractFingerprint: "",
  };
  node.contractFingerprint = workflowActionContractFingerprint(node);
  const manifest = {
    key: "example.fixture",
    version: "0.1.0",
    connectionTypes: [],
    workflowNodes: [node],
    configurationVariables: [],
    backend: { entryPoint: "backend/plugin.wasm" },
    frontend: {
      entryPoint: "frontend/remoteEntry.js",
      moduleName: "example_fixture",
      exposes: [MODULE],
      extensions: ["catalog", "editor", "presentation"].map((point) => ({
        kind: "ui",
        key: `format-label-${point}`,
        module: MODULE,
        target: { surface: "custom", key: "workflow.node", point },
        contract: { id: "plugmatica.workflow.node.host", version: "^1.1.0" },
        metadata: { workflowNode: { nodeType: NODE } },
      })),
    },
  };
  fs.mkdirSync(path.join(root, "backend"));
  fs.mkdirSync(path.join(root, "frontend"));
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));
  fs.writeFileSync(
    path.join(root, "backend/descriptor.json"),
    JSON.stringify({
      workflowNodes: [node],
      connectionTypes: [],
      commands: [{ key: "labels.format" }],
    }),
  );
  fs.writeFileSync(
    path.join(root, "backend/plugin.wasm"),
    Buffer.from("0061736d01000000", "hex"),
  );
  fs.writeFileSync(
    path.join(root, "frontend/remoteEntry.js"),
    `const exposes = {"${MODULE}":()=>import("./format.js")};\nexport { exposes };\n` +
      "// built federation asset\n".repeat(8),
  );
  fs.writeFileSync(
    path.join(root, "frontend/format.js"),
    "export const name = 'format-label';\n",
  );
  function updateManifest(fn: (manifest: FixtureManifest) => void) {
    const p = path.join(root, "manifest.json");
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    fn(m);
    fs.writeFileSync(p, JSON.stringify(m));
  }
  return { root, node, updateManifest };
}

function inspect(
  root: string,
  opts: Partial<Parameters<typeof inspectWorkflowNodePackage>[0]> = {},
) {
  return inspectWorkflowNodePackage({
    packageRoot: root,
    requireUi: true,
    ...opts,
  });
}
function codes(report: ReturnType<typeof inspectWorkflowNodePackage>) {
  return report.issues.map(({ code }) => code);
}

test("assembled action, all three contributed facets and valid frontend assets are independently inspectable", () => {
  const { root } = createPackage();
  const report = inspect(root);
  assert.equal(report.packageStatus, "valid", JSON.stringify(report.issues));
  assert.equal(report.registryStatus, "not_checked");
  assert.equal(report.browserStatus, "not_checked");
  assert.equal(report.nodes[0].nodeType, NODE);
  assert.equal(report.nodes[0].frontendModule, MODULE);
  assert.equal(report.nodes[0].frontendAssociation, "compiler_metadata");
  assert.deepEqual(report.modules[0].points, [
    "catalog",
    "editor",
    "presentation",
  ]);
  assert.match(
    formatWorkflowNodePackageInspection(report),
    /browser facet loading: not_checked/,
  );
});

test("active registry evidence is separate from package check and validates matching action fingerprints", () => {
  const { root, node } = createPackage();
  const registry = path.join(root, "snapshot.json");
  fs.writeFileSync(registry, JSON.stringify([node]));
  let report = inspect(root, { registryJson: registry });
  assert.equal(report.registryStatus, "matched");
  assert.equal(report.nodes[0].registryStatus, "matched");
  assert.equal(report.browserStatus, "not_checked");
  fs.writeFileSync(
    registry,
    JSON.stringify([{ ...node, contractFingerprint: "b".repeat(64) }]),
  );
  report = inspect(root, { registryJson: registry });
  assert.equal(report.registryStatus, "mismatch");
  assert.equal(
    report.packageStatus,
    "valid",
    "a stale runtime does not make the packaged bytes invalid",
  );
  assert.ok(codes(report).includes("active_registry_mismatch"));
  assert.equal(
    report.issues.find((issue) => issue.code === "active_registry_mismatch")
      ?.scope,
    "registry",
  );
});

test("stale backend projection is rejected even if UI contributions are complete", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.workflowNodes[0].contractVersion = 2;
  });
  const report = inspect(root);
  assert.equal(report.packageStatus, "invalid");
  assert.ok(codes(report).includes("stale_backend_projection"));
});

test("missing or duplicate Workflow facets fail a require-ui package audit", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.frontend.extensions.pop();
  });
  assert.ok(codes(inspect(root)).includes("workflow_facet_missing"));
  updateManifest((m) => {
    m.frontend.extensions.push(m.frontend.extensions[0]);
  });
  assert.ok(codes(inspect(root)).includes("workflow_point_duplicate"));
});

test("backend-only Workflow action remains supported unless UI was explicitly required", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    delete m.frontend;
  });
  const relaxed = inspect(root, { requireUi: false });
  assert.equal(relaxed.packageStatus, "valid");
  assert.equal(inspect(root).packageStatus, "invalid");
});

test("mismatched contract, unexposed module and placeholder JS are rejected", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.frontend.extensions[0].contract.version = "^9.0.0";
    m.frontend.exposes = [];
  });
  let report = inspect(root);
  assert.ok(codes(report).includes("workflow_contract_invalid"));
  assert.ok(codes(report).includes("workflow_module_not_exposed"));
  fs.writeFileSync(path.join(root, "frontend/remoteEntry.js"), "export {};\n");
  report = inspect(root);
  assert.ok(codes(report).includes("frontend_placeholder"));
  assert.ok(codes(report).includes("frontend_expose_not_compiled"));
});

test("missing assets and unsafe manifest entry paths are rejected", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.frontend.entryPoint = "../remoteEntry.js";
  });
  const report = inspect(root);
  assert.ok(codes(report).includes("unsafe_package_path"));
  fs.unlinkSync(path.join(root, "backend/plugin.wasm"));
  assert.ok(codes(inspect(root)).includes("package_asset_missing"));
});

test("frontend symlink paths are rejected even when their targets exist", () => {
  const { root } = createPackage();
  fs.unlinkSync(path.join(root, "frontend/format.js"));
  fs.symlinkSync(
    path.join(root, "frontend/remoteEntry.js"),
    path.join(root, "frontend/format.js"),
  );
  const report = inspect(root);
  assert.ok(codes(report).includes("frontend_symlink"));
  assert.equal(report.packageStatus, "invalid");
});

test("unrecognized runtime snapshot schema is an explicit error, not a silent pass", () => {
  const { root } = createPackage();
  const registry = path.join(root, "snapshot.json");
  fs.writeFileSync(registry, JSON.stringify({ unrelated: [] }));
  assert.ok(
    codes(inspect(root, { registryJson: registry })).includes(
      "registry_json_invalid",
    ),
  );
});

test("missing local federation chunks are rejected, even when the remote entry parses", () => {
  const { root } = createPackage();
  fs.unlinkSync(path.join(root, "frontend/format.js"));
  assert.ok(codes(inspect(root)).includes("frontend_chunk_missing"));
});

test("executor must reference a real compiled backend command, not just an arbitrary string", () => {
  const { root } = createPackage();
  const descriptor = path.join(root, "backend/descriptor.json");
  const d = JSON.parse(fs.readFileSync(descriptor, "utf8"));
  d.commands = [];
  fs.writeFileSync(descriptor, JSON.stringify(d));
  assert.ok(codes(inspect(root)).includes("missing_backend_command"));
});

test("duplicate effective-registry type is rejected even when fingerprints match", () => {
  const { root, node } = createPackage();
  const registry = path.join(root, "effective.json");
  fs.writeFileSync(registry, JSON.stringify([node, node]));
  const report = inspect(root, { registryJson: registry });
  assert.equal(report.registryStatus, "mismatch");
  assert.equal(report.nodes[0].registryStatus, "mismatch");
  assert.ok(codes(report).includes("active_registry_mismatch"));
});

test("invalid registry input cannot leave a misleading not_checked registry status", () => {
  const { root } = createPackage();
  const report = inspect(root, {
    registryJson: path.join(root, "missing-effective.json"),
  });
  assert.equal(report.registryStatus, "mismatch");
  assert.equal(
    report.packageStatus,
    "valid",
    "invalid registry evidence is not a package failure",
  );
});

test("repeated exposed module names and invalid facet shapes fail package inspection", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.frontend.exposes.push(MODULE);
    m.backend = "invalid-backend-object";
  });
  const report = inspect(root);
  assert.ok(codes(report).includes("frontend_exposes_invalid"));
  assert.ok(codes(report).includes("backend_facet_invalid"));
});

test("corrupt registry data cannot hide malformed entries or turn a package invalid", () => {
  const { root, node } = createPackage();
  const registry = path.join(root, "effective.json");
  fs.writeFileSync(registry, JSON.stringify([node, null]));
  const report = inspect(root, { registryJson: registry });
  assert.equal(report.registryStatus, "mismatch");
  assert.equal(report.packageStatus, "valid");
  assert.ok(codes(report).includes("registry_json_invalid"));
  assert.equal(
    report.issues.find((issue) => issue.code === "registry_json_invalid")
      ?.scope,
    "registry",
  );
});

test("invalid backend package remains invalid even when its runtime snapshot matches", () => {
  const { root, node } = createPackage();
  const registry = path.join(root, "effective.json");
  fs.writeFileSync(registry, JSON.stringify([node]));
  fs.unlinkSync(path.join(root, "backend/plugin.wasm"));
  const report = inspect(root, { registryJson: registry });
  assert.equal(report.packageStatus, "invalid");
  assert.equal(report.registryStatus, "matched");
  assert.ok(codes(report).includes("package_asset_missing"));
});

test("duplicate Workflow contribution identity across different modules is invalid", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.frontend.exposes.push("./nodes/Extra");
    m.frontend.extensions.push({
      ...m.frontend.extensions[0],
      module: "./nodes/Extra",
    });
  });
  const report = inspect(root);
  assert.ok(codes(report).includes("workflow_contribution_key_invalid"));
  assert.equal(report.packageStatus, "invalid");
});

test("invalid packaged node arrays and frontend extension lists fail explicitly", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((m) => {
    m.workflowNodes = { invalid: true };
    m.frontend.extensions = { invalid: true };
  });
  const report = inspect(root);
  assert.ok(codes(report).includes("manifest_nodes_invalid"));
  assert.ok(codes(report).includes("frontend_extensions_invalid"));
  assert.equal(report.packageStatus, "invalid");
});

// DX6d: exercise the canonical backend projection, not just fingerprint strings.
// The runtime uses precisely this descriptor-owned manifest contract.
test("manifest action metadata cannot drift from the compiled Rust descriptor even with matching fingerprints", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((manifest) => {
    manifest.workflowNodes[0].title = "Different UI title";
    manifest.workflowNodes[0].executor.command = "labels.other";
  });
  const report = inspect(root);
  assert.ok(codes(report).includes("backend_projection_invalid"));
  assert.equal(report.packageStatus, "invalid");
});

test("unprojected Connection types and stale Connection schema are rejected", () => {
  const { root, updateManifest } = createPackage();
  updateManifest((manifest) => {
    manifest.connectionTypes = [
      { key: "example.fixture:sftp", configSchema: { type: "object" } },
    ];
  });
  assert.ok(codes(inspect(root)).includes("backend_projection_invalid"));
});

test("an action fingerprint must match its executable schema, not only the manifest copy", () => {
  const { root } = createPackage();
  const descriptorPath = path.join(root, "backend/descriptor.json");
  const descriptor = JSON.parse(fs.readFileSync(descriptorPath, "utf8"));
  descriptor.workflowNodes[0].inputSchema.properties = {
    path: { type: "string" },
  };
  fs.writeFileSync(descriptorPath, JSON.stringify(descriptor));
  assert.ok(codes(inspect(root)).includes("backend_projection_invalid"));
});

function withEventTrigger(pkg: ReturnType<typeof createPackage>) {
  const descriptorPath = path.join(pkg.root, "backend/descriptor.json");
  const descriptor = JSON.parse(fs.readFileSync(descriptorPath, "utf8"));
  const event = {
    key: "file.created",
    title: "File created",
    payloadSchema: { type: "object", properties: { file: { type: "string" } } },
    access: { visibility: "public", capability: null, requiredScope: null },
    contractVersion: 1,
    workflow: { triggerable: true, publishable: false, requiredScopes: [] },
    contractFingerprint: "",
  };
  event.contractFingerprint = workflowEventContractFingerprint(event);
  descriptor.events = [event];
  fs.writeFileSync(descriptorPath, JSON.stringify(descriptor));
  pkg.updateManifest((manifest) => {
    const projection = projectBackendManifest(
      { key: "example.fixture" },
      descriptor,
    );
    manifest.workflowNodes = projection.workflowNodes;
    manifest.connectionTypes = projection.connectionTypes;
    manifest.configurationVariables = projection.configurationVariables;
  });
  return { event, trigger: "example.fixture:trigger:event.file.created" };
}

test("generated owned event triggers are valid without action UI facets and are separately reported", () => {
  const pkg = createPackage();
  const { trigger } = withEventTrigger(pkg);
  const report = inspect(pkg.root);
  assert.equal(report.packageStatus, "valid", JSON.stringify(report.issues));
  assert.deepEqual(
    report.nodes.map((entry) => entry.nodeType),
    [NODE],
  );
  assert.deepEqual(
    report.triggers.map((entry) => entry.nodeType),
    [trigger],
  );
  assert.equal(
    report.modules.length,
    1,
    "triggerable event must not require an editor/catalog/presentation",
  );
  assert.match(
    formatWorkflowNodePackageInspection(report),
    /Generated event-trigger Workflow types/,
  );
});

test("the effective runtime registry must agree about generated triggers as well as actions", () => {
  const pkg = createPackage();
  const { trigger } = withEventTrigger(pkg);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(pkg.root, "manifest.json"), "utf8"),
  );
  const registry = path.join(pkg.root, "effective.json");
  fs.writeFileSync(registry, JSON.stringify(manifest.workflowNodes));
  const matched = inspect(pkg.root, { registryJson: registry });
  assert.equal(matched.registryStatus, "matched");
  assert.equal(matched.triggers[0].registryStatus, "matched");
  fs.writeFileSync(
    registry,
    JSON.stringify(
      manifest.workflowNodes.filter(
        (entry: { nodeType: string }) => entry.nodeType !== trigger,
      ),
    ),
  );
  const missing = inspect(pkg.root, { registryJson: registry });
  assert.equal(missing.packageStatus, "valid");
  assert.equal(missing.registryStatus, "mismatch");
  assert.equal(missing.triggers[0].registryStatus, "missing");
});

test("stale generated trigger projection fails even though the underlying action matches", () => {
  const pkg = createPackage();
  withEventTrigger(pkg);
  pkg.updateManifest((manifest) => {
    manifest.workflowNodes.pop();
  });
  assert.ok(codes(inspect(pkg.root)).includes("backend_projection_invalid"));
});

test("backend-only trigger package does not incorrectly require frontend UI", () => {
  const pkg = createPackage();
  const { trigger } = withEventTrigger(pkg);
  const descriptorPath = path.join(pkg.root, "backend/descriptor.json");
  const descriptor = JSON.parse(fs.readFileSync(descriptorPath, "utf8"));
  descriptor.workflowNodes = [];
  fs.writeFileSync(descriptorPath, JSON.stringify(descriptor));
  pkg.updateManifest((manifest) => {
    manifest.workflowNodes = projectBackendManifest(
      { key: manifest.key },
      descriptor,
    ).workflowNodes;
    delete manifest.frontend;
  });
  const report = inspect(pkg.root, { requireUi: true });
  assert.equal(report.packageStatus, "valid", JSON.stringify(report.issues));
  assert.equal(report.nodes.length, 0);
  assert.deepEqual(
    report.triggers.map((item) => item.nodeType),
    [trigger],
  );
});

test("require-ui rejects metadata-free facets even when filenames and contribution counts happen to match", () => {
  const pkg = createPackage();
  pkg.updateManifest((manifest) => {
    for (const ext of manifest.frontend.extensions) delete ext.metadata;
  });
  const report = inspect(pkg.root);
  assert.equal(report.packageStatus, "invalid");
  assert.ok(codes(report).includes("workflow_node_metadata_missing"));
  assert.ok(codes(report).includes("workflow_node_facet_missing"));
  const relaxed = inspect(pkg.root, { requireUi: false });
  assert.equal(relaxed.packageStatus, "valid");
  assert.equal(relaxed.nodes[0].frontendAssociation, "convention_only");
});

test("compiler metadata cannot claim a foreign or unregistered Workflow action", () => {
  const pkg = createPackage();
  pkg.updateManifest((manifest) => {
    for (const ext of manifest.frontend.extensions) {
      ext.metadata.workflowNode.nodeType = "foreign.plugin:action:format-label";
    }
  });
  const report = inspect(pkg.root);
  assert.ok(codes(report).includes("workflow_node_metadata_unknown_action"));
  assert.ok(codes(report).includes("workflow_node_facet_missing"));
});

test("invalid compiler metadata cannot masquerade as an action association", () => {
  const pkg = createPackage();
  pkg.updateManifest((manifest) => {
    manifest.frontend.extensions[0].metadata = {
      workflowNode: { nodeType: 123 },
    };
  });
  assert.ok(
    codes(inspect(pkg.root)).includes("workflow_node_metadata_invalid"),
  );
});

test("a second action cannot reuse the same frontend module even when it has three facets", () => {
  const pkg = createPackage();
  const descPath = path.join(pkg.root, "backend/descriptor.json");
  const desc = JSON.parse(fs.readFileSync(descPath, "utf8"));
  const second = {
    ...structuredClone(desc.workflowNodes[0]),
    nodeType: "example.fixture:action:other",
  };
  second.contractFingerprint = workflowActionContractFingerprint(second);
  desc.workflowNodes.push(second);
  fs.writeFileSync(descPath, JSON.stringify(desc));
  pkg.updateManifest((manifest) => {
    manifest.workflowNodes = projectBackendManifest(
      { key: manifest.key },
      desc,
    ).workflowNodes;
    for (const point of ["catalog", "editor", "presentation"]) {
      manifest.frontend.extensions.push({
        ...structuredClone(
          manifest.frontend.extensions.find(
            (item: { target: { point: string } }) =>
              item.target.point === point,
          ),
        ),
        key: `other-${point}`,
        metadata: { workflowNode: { nodeType: second.nodeType } },
      });
    }
  });
  const report = inspect(pkg.root);
  assert.ok(codes(report).includes("workflow_module_multiple_actions"));
});

test("per-action UI completeness cannot be disguised by a matching total module count", () => {
  const pkg = createPackage();
  const descPath = path.join(pkg.root, "backend/descriptor.json");
  const desc = JSON.parse(fs.readFileSync(descPath, "utf8"));
  const second = {
    ...structuredClone(desc.workflowNodes[0]),
    nodeType: "example.fixture:action:other",
  };
  second.contractFingerprint = workflowActionContractFingerprint(second);
  desc.workflowNodes.push(second);
  fs.writeFileSync(descPath, JSON.stringify(desc));
  pkg.updateManifest((manifest) => {
    manifest.workflowNodes = projectBackendManifest(
      { key: manifest.key },
      desc,
    ).workflowNodes;
    manifest.frontend.exposes.push("./nodes/Unrelated");
    // Add exactly three unrelated facets on a second module, all claiming the
    // FIRST action. Module count == action count, but second action has no UI.
    for (const point of ["catalog", "editor", "presentation"]) {
      manifest.frontend.extensions.push({
        ...structuredClone(
          manifest.frontend.extensions.find(
            (item: { target: { point: string } }) =>
              item.target.point === point,
          ),
        ),
        key: `unrelated-${point}`,
        module: "./nodes/Unrelated",
      });
    }
  });
  const report = inspect(pkg.root);
  assert.ok(codes(report).includes("workflow_node_multiple_modules"));
  assert.ok(codes(report).includes("workflow_node_facet_missing"));
});
