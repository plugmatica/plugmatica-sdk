import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { installPluginPackage, packagePlugin } from "./lifecycle";
import {
  workflowActionContractFingerprint,
  workflowEventContractFingerprint,
} from "./generate";
import { PLUGIN_MANIFEST_VERSION, PLUGIN_PROTOCOL_VERSION } from "./types";

vitestTest("lifecycle contracts", async () => {
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-lifecycle-"),
  );
  try {
    const fullStack = path.join(scratch, "full-stack");
    fs.mkdirSync(path.join(fullStack, "frontend", "dist"), { recursive: true });
    fs.mkdirSync(path.join(fullStack, "frontend", "i18n"), { recursive: true });
    fs.mkdirSync(path.join(fullStack, "backend"), { recursive: true });
    fs.writeFileSync(
      path.join(fullStack, "manifest.source.json"),
      JSON.stringify({
        key: "acme.orders",
        name: "Orders",
        version: "1.2.3",
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "acme_orders",
        },
        backend: { entryPoint: "backend/plugin.wasm", capabilities: [] },
        localization: {
          resources: [
            { locale: "fr-FR", path: "localization/orders.fr-FR.json" },
          ],
        },
      }),
    );
    fs.writeFileSync(
      path.join(fullStack, "manifest.json"),
      JSON.stringify({
        manifestVersion: PLUGIN_MANIFEST_VERSION,
        protocolVersion: PLUGIN_PROTOCOL_VERSION,
        key: "acme.orders",
        name: "Orders",
        version: "1.2.3",
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "acme_orders",
          styles: [],
        },
        backend: { entryPoint: "backend/plugin.wasm", capabilities: [] },
        // A frontend-generated manifest must carry all backend-owned projections,
        // including explicitly empty catalogues. Packaging never fills them in.
        connectionTypes: [],
        workflowNodes: [],
        configurationVariables: [],
        localization: {
          resources: [
            { locale: "fr-FR", path: "localization/orders.fr-FR.json" },
          ],
        },
      }),
    );
    fs.writeFileSync(
      path.join(fullStack, "frontend", "dist", "remoteEntry.js"),
      "export {};\n",
    );
    fs.writeFileSync(
      path.join(fullStack, "frontend", "i18n", "en-GB.json"),
      "{}\n",
    );
    fs.writeFileSync(path.join(fullStack, "backend", "plugin.wasm"), "wasm");
    fs.writeFileSync(
      path.join(fullStack, "backend", "descriptor.json"),
      JSON.stringify({ entities: [], entityAugmentations: [] }),
    );
    fs.mkdirSync(path.join(fullStack, "localization"), { recursive: true });
    fs.writeFileSync(
      path.join(fullStack, "localization", "orders.fr-FR.json"),
      "{}\n",
    );

    const packaged = packagePlugin({ root: fullStack });
    const packagedManifest = JSON.parse(
      fs.readFileSync(path.join(packaged.packageRoot, "manifest.json"), "utf8"),
    );
    for (const field of [
      "connectionTypes",
      "workflowNodes",
      "configurationVariables",
    ]) {
      assert.deepEqual(packagedManifest[field], []);
    }
    assert.equal(packaged.pluginKey, "acme.orders");
    assert.equal(packaged.version, "1.2.3");
    assert.ok(
      fs.existsSync(
        path.join(packaged.packageRoot, "frontend", "remoteEntry.js"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(packaged.packageRoot, "frontend", "i18n", "en-GB.json"),
      ),
    );
    assert.ok(
      fs.existsSync(path.join(packaged.packageRoot, "backend", "plugin.wasm")),
    );
    assert.ok(
      fs.existsSync(
        path.join(packaged.packageRoot, "backend", "descriptor.json"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(packaged.packageRoot, "localization", "orders.fr-FR.json"),
      ),
    );

    const bundleRoot = path.join(scratch, "runtime-plugins");
    const installed = installPluginPackage({
      packageRoot: packaged.packageRoot,
      bundleRoot,
    });
    assert.equal(
      installed.installRoot,
      path.join(bundleRoot, "acme.orders", "1.2.3"),
    );
    assert.ok(fs.existsSync(path.join(installed.installRoot, "manifest.json")));

    const backendOnly = path.join(scratch, "backend-only");
    fs.mkdirSync(path.join(backendOnly, "backend"), { recursive: true });
    fs.writeFileSync(
      path.join(backendOnly, "manifest.source.json"),
      JSON.stringify({
        key: "acme.worker",
        version: "0.1.0",
        backend: { entryPoint: "backend/plugin.wasm", capabilities: [] },
      }),
    );
    fs.writeFileSync(path.join(backendOnly, "backend", "plugin.wasm"), "wasm");
    fs.writeFileSync(
      path.join(backendOnly, "backend", "descriptor.json"),
      JSON.stringify({ entities: [], entityAugmentations: [] }),
    );
    const backendPackage = packagePlugin({ root: backendOnly });
    const backendManifest = JSON.parse(
      fs.readFileSync(
        path.join(backendPackage.packageRoot, "manifest.json"),
        "utf8",
      ),
    );
    assert.equal(backendManifest.manifestVersion, PLUGIN_MANIFEST_VERSION);
    assert.equal(backendManifest.protocolVersion, PLUGIN_PROTOCOL_VERSION);

    // Backend-only packages must expose the same descriptor-owned catalogue as
    // Vite-generated full-stack packages. Use only local package artifacts.
    const workerDescriptor = {
      entities: [],
      entityAugmentations: [],
      commands: [
        {
          key: "worker.list",
          handler: "worker.list",
          access: {
            visibility: "internal",
            capability: null,
            requiredScope: "worker.read",
          },
        },
      ],
      connectionTypes: [
        {
          key: "acme.worker:sftp",
          title: "Worker SFTP",
          transport: "sftp",
          configSchema: { type: "object", required: ["host", "username"] },
          secretSchema: { type: "object" },
          healthTest: { command: "worker.health", label: "Test" },
        },
      ],
      workflowNodes: [
        {
          nodeType: "acme.worker:action:list",
          title: "List worker directory",
          category: "Worker",
          kind: "action",
          configSchema: { type: "object" },
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          requiredScopes: ["worker.read"],
          resourceBindings: [],
          executor: { kind: "command", command: "worker.list" },
          idempotency: "at_most_once",
          retryPolicy: {
            maxAttempts: 1,
            initialBackoffSeconds: 1,
            maxBackoffSeconds: 1,
          },
          contractVersion: 1,
          contractFingerprint: "",
        },
      ],
      events: [
        {
          key: "job.completed",
          access: {
            visibility: "public",
            capability: null,
            requiredScope: null,
          },
          title: "Job completed",
          description: "",
          payloadSchema: { type: "object" },
          contractVersion: 1,
          contractFingerprint: "",
          workflow: {
            triggerable: true,
            publishable: false,
            requiredScopes: ["jobs.read"],
          },
        },
      ],
    };
    workerDescriptor.workflowNodes[0].contractFingerprint =
      workflowActionContractFingerprint(workerDescriptor.workflowNodes[0]);
    workerDescriptor.events[0].contractFingerprint =
      workflowEventContractFingerprint(workerDescriptor.events[0]);
    fs.writeFileSync(
      path.join(backendOnly, "backend", "descriptor.json"),
      JSON.stringify(workerDescriptor),
    );
    const workerPackage = packagePlugin({ root: backendOnly });
    const workerManifestPath = path.join(
      workerPackage.packageRoot,
      "manifest.json",
    );
    const workerManifest = JSON.parse(
      fs.readFileSync(workerManifestPath, "utf8"),
    );
    assert.deepEqual(
      workerManifest.connectionTypes,
      workerDescriptor.connectionTypes,
    );
    assert.deepEqual(
      workerManifest.workflowNodes[0],
      workerDescriptor.workflowNodes[0],
    );
    assert.equal(
      workerManifest.workflowNodes[1].nodeType,
      "acme.worker:trigger:event.job.completed",
    );
    assert.equal(
      workerManifest.workflowNodes[1].contractFingerprint,
      workerDescriptor.events[0].contractFingerprint,
    );
    assert.equal(workerManifest.backend.descriptor, undefined);
    installPluginPackage({
      packageRoot: workerPackage.packageRoot,
      bundleRoot,
    });

    // Re-packaging must remove deleted declarations, not retain stale catalogues.
    fs.writeFileSync(
      path.join(backendOnly, "backend", "empty-descriptor.json"),
      JSON.stringify({ entities: [] }),
    );
    const emptyWorkerPackage = packagePlugin({
      root: backendOnly,
      backendDescriptor: "backend/empty-descriptor.json",
      out: "dist/empty-worker",
    });
    const emptyWorkerManifest = JSON.parse(
      fs.readFileSync(
        path.join(emptyWorkerPackage.packageRoot, "manifest.json"),
        "utf8",
      ),
    );
    assert.deepEqual(emptyWorkerManifest.connectionTypes, []);
    assert.deepEqual(emptyWorkerManifest.workflowNodes, []);

    // install validates, it does not invent missing projection data.
    for (const field of ["connectionTypes", "workflowNodes"]) {
      const incomplete = { ...workerManifest };
      delete incomplete[field];
      fs.writeFileSync(workerManifestPath, JSON.stringify(incomplete));
      assert.throws(
        () =>
          installPluginPackage({
            packageRoot: workerPackage.packageRoot,
            bundleRoot,
          }),
        /must exactly match the backend descriptor projection/,
      );
      // A failed install must not remove a previously installed valid package.
      const installedWorker = JSON.parse(
        fs.readFileSync(
          path.join(bundleRoot, "acme.worker", "0.1.0", "manifest.json"),
          "utf8",
        ),
      );
      assert.deepEqual(
        installedWorker.connectionTypes,
        workerDescriptor.connectionTypes,
      );
    }
    fs.writeFileSync(workerManifestPath, JSON.stringify(workerManifest));

    const workerSourcePath = path.join(backendOnly, "manifest.source.json");
    const workerSource = JSON.parse(fs.readFileSync(workerSourcePath, "utf8"));
    for (const field of ["connectionTypes", "workflowNodes"]) {
      fs.writeFileSync(
        workerSourcePath,
        JSON.stringify({ ...workerSource, [field]: [] }),
      );
      assert.throws(
        () => packagePlugin({ root: backendOnly }),
        /must not author/,
      );
    }
    fs.writeFileSync(workerSourcePath, JSON.stringify(workerSource));

    // A frontend-generated manifest must agree with the descriptor being shipped.
    const fullStackDescriptor = {
      ...workerDescriptor,
      connectionTypes: [
        { ...workerDescriptor.connectionTypes[0], key: "acme.orders:sftp" },
      ],
      workflowNodes: [
        {
          ...workerDescriptor.workflowNodes[0],
          nodeType: "acme.orders:action:list",
        },
      ],
      events: [],
    };
    fullStackDescriptor.workflowNodes[0].contractFingerprint =
      workflowActionContractFingerprint(fullStackDescriptor.workflowNodes[0]);
    fs.writeFileSync(
      path.join(fullStack, "backend", "descriptor.json"),
      JSON.stringify(fullStackDescriptor),
    );
    assert.throws(
      () => packagePlugin({ root: fullStack, out: "dist/catalogue" }),
      /connectionTypes must exactly match/,
    );
    const fullStackManifestPath = path.join(fullStack, "manifest.json");
    const fullStackManifest = JSON.parse(
      fs.readFileSync(fullStackManifestPath, "utf8"),
    );
    Object.assign(fullStackManifest, {
      connectionTypes: fullStackDescriptor.connectionTypes,
      workflowNodes: fullStackDescriptor.workflowNodes,
    });
    fs.writeFileSync(fullStackManifestPath, JSON.stringify(fullStackManifest));
    const fullStackCatalogue = packagePlugin({
      root: fullStack,
      out: "dist/catalogue",
    });
    installPluginPackage({
      packageRoot: fullStackCatalogue.packageRoot,
      bundleRoot,
    });

    const frontendSeeded = path.join(scratch, "frontend-seeded");
    fs.mkdirSync(path.join(frontendSeeded, "frontend", "dist"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(frontendSeeded, "backend", "seeds"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(frontendSeeded, "manifest.source.json"),
      JSON.stringify({
        key: "acme.frontend-seeded",
        name: "Frontend Seeded",
        version: "1.0.0",
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "acme_frontend_seeded",
        },
      }),
    );
    fs.writeFileSync(
      path.join(frontendSeeded, "manifest.json"),
      JSON.stringify({
        manifestVersion: PLUGIN_MANIFEST_VERSION,
        protocolVersion: PLUGIN_PROTOCOL_VERSION,
        key: "acme.frontend-seeded",
        name: "Frontend Seeded",
        version: "1.0.0",
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "acme_frontend_seeded",
          styles: [],
        },
      }),
    );
    fs.writeFileSync(
      path.join(frontendSeeded, "frontend", "dist", "remoteEntry.js"),
      "export {};\n",
    );
    fs.writeFileSync(
      path.join(frontendSeeded, "backend", "seeds", "development.yaml"),
      "workflows: []\n",
    );
    const frontendSeededPackage = packagePlugin({ root: frontendSeeded });
    assert.ok(
      fs.existsSync(
        path.join(
          frontendSeededPackage.packageRoot,
          "backend",
          "seeds",
          "development.yaml",
        ),
      ),
    );

    const localizationOnly = path.join(scratch, "localization-only");
    fs.mkdirSync(path.join(localizationOnly, "localization"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(localizationOnly, "manifest.source.json"),
      JSON.stringify({
        key: "acme.fr",
        version: "1.0.0",
        localization: {
          resources: [{ locale: "fr-FR", path: "localization/fr-FR.json" }],
        },
      }),
    );
    fs.writeFileSync(
      path.join(localizationOnly, "localization", "fr-FR.json"),
      "{}\n",
    );
    const localizationPackage = packagePlugin({ root: localizationOnly });
    assert.ok(
      fs.existsSync(
        path.join(
          localizationPackage.packageRoot,
          "localization",
          "fr-FR.json",
        ),
      ),
    );

    assert.throws(
      () => packagePlugin({ root: backendOnly, out: "backend/package" }),
      /overlaps protected plugin input/i,
    );

    assert.throws(
      () =>
        installPluginPackage({
          packageRoot: packaged.packageRoot,
          bundleRoot: path.join(packaged.packageRoot, "nested-runtime"),
        }),
      /overlaps assembled package/i,
    );

    assert.throws(
      () =>
        installPluginPackage({
          packageRoot: packaged.packageRoot,
          bundleRoot: "",
        }),
      /bundle root is required/i,
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  console.log("plugin lifecycle tests passed");
});

vitestTest(
  "plugin install rejects manifest path traversal before touching bundle files",
  () => {
    const scratch = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-install-boundary-"),
    );
    try {
      const packageRoot = path.join(scratch, "package");
      const bundleRoot = path.join(scratch, "bundles");
      const outside = path.join(scratch, "outside");
      const sentinel = path.join(outside, "1.2.3", "keep.txt");
      fs.mkdirSync(packageRoot, { recursive: true });
      fs.mkdirSync(path.dirname(sentinel), { recursive: true });
      fs.writeFileSync(sentinel, "do not remove");

      const base = {
        manifestVersion: PLUGIN_MANIFEST_VERSION,
        protocolVersion: PLUGIN_PROTOCOL_VERSION,
        key: "acme.orders",
        version: "1.2.3",
        localization: { resources: [] },
      };
      for (const [field, value] of [
        ["key", "../outside"],
        ["version", "../../outside"],
        ["key", "acme\\orders"],
        ["version", ".."],
      ] as const) {
        fs.writeFileSync(
          path.join(packageRoot, "manifest.json"),
          JSON.stringify({ ...base, [field]: value }),
        );
        assert.throws(
          () => installPluginPackage({ packageRoot, bundleRoot }),
          /must be a single filesystem path segment/,
          `${field}=${value}`,
        );
        assert.equal(fs.readFileSync(sentinel, "utf8"), "do not remove");
      }

      fs.writeFileSync(
        path.join(packageRoot, "manifest.json"),
        JSON.stringify(base),
      );
      const installed = installPluginPackage({ packageRoot, bundleRoot });
      assert.equal(
        installed.installRoot,
        path.join(bundleRoot, "acme.orders", "1.2.3"),
      );
      assert.ok(
        fs.existsSync(path.join(installed.installRoot, "manifest.json")),
      );
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  },
);
