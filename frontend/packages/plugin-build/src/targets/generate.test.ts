import { test as vitestTest } from "vitest";
import {
  generatePluginManifest,
  PluginManifestGenerationError,
} from "../generate";
import {
  createCurrentExtensionContract,
  standardSurfaceDefinition,
  type PluginExtensionEvent,
  type PluginExtensionProvider,
  type PluginExtensionSurface,
} from "@plugmatica/core-sdk";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

import {
  createExtensionTargetReference,
  generateExtensionTargets,
  targetAccessPath,
} from "./generate";

vitestTest("targets — generate contracts", async () => {
  const custom: PluginExtensionSurface = {
    key: "customer.detail.timeline",
    surface: "custom",
    contract: { id: "acme.customer.timeline", version: "2.1.0" },
    points: [{ key: "items", multiple: true }],
    operations: ["reload"],
  };
  const events: PluginExtensionEvent[] = [
    {
      key: "customer.saved",
      contract: { id: "acme.customer.saved", version: "1.2.0" },
      multiple: true,
    },
  ];
  const providers: PluginExtensionProvider[] = [
    {
      key: "customer.display-name",
      contract: { id: "acme.customer.display-name", version: "3.0.0" },
      multiple: false,
    },
  ];
  const anchoredTabs: PluginExtensionSurface = {
    ...standardSurfaceDefinition("tabs", "customer.detail.tabs"),
    points: standardSurfaceDefinition(
      "tabs",
      "customer.detail.tabs",
    ).points.map((point) =>
      point.key === "items"
        ? {
            ...point,
            ownerAnchors: ["activity", "contacts"],
            ownerAnchorsComplete: true,
          }
        : point,
    ),
  };

  const contract = createCurrentExtensionContract({
    surfaces: [
      anchoredTabs,
      standardSurfaceDefinition("form", "customer.detail.form"),
      custom,
    ],
    events,
    providers,
  });

  const reference = createExtensionTargetReference({
    pluginKey: "plugmatica.customer",
    pluginVersion: "4.5.6",
    contract,
  });
  assert.equal(reference.generatedFrom, "current-extension-contract");
  assert.equal(reference.plugin.key, "plugmatica.customer");
  assert.equal(reference.plugin.version, "4.5.6");
  assert.equal(reference.packageSubpath, "./extensions");
  assert.ok(
    reference.targets.ui.some(
      (target) =>
        target.surface === "tabs" &&
        target.key === "customer.detail.tabs" &&
        target.point === "items" &&
        target.contract.id === "plugmatica.ui.tabs" &&
        target.contract.version === "^1.0.0",
    ),
  );
  assert.ok(
    reference.targets.ui.some(
      (target) =>
        target.surface === "custom" &&
        target.key === "customer.detail.timeline" &&
        target.point === "items" &&
        target.contract.id === "acme.customer.timeline" &&
        target.contract.version === "^2.1.0",
    ),
  );
  assert.equal(reference.targets.events[0]?.pluginVersion, "4.5.6");
  assert.equal(reference.targets.providers[0]?.contract.version, "^3.0.0");
  const tabItemsTarget = reference.targets.ui.find(
    (target) =>
      target.surface === "tabs" &&
      target.key === "customer.detail.tabs" &&
      target.point === "items",
  );
  assert.deepEqual(tabItemsTarget?.ownerAnchors, ["activity", "contacts"]);
  assert.equal(tabItemsTarget?.ownerAnchorsComplete, true);

  const generated = generateExtensionTargets({
    pluginKey: "plugmatica.customer",
    pluginVersion: "4.5.6",
    contract,
  });
  assert.equal(generated.namespace, "customer");
  assert.ok(generated.sourceModule.includes("customer.detail.tabs"));
  assert.ok(generated.sourceModule.includes("$points"));
  assert.ok(generated.sourceModule.includes("$operations"));
  assert.ok(generated.sourceModule.includes("$events"));
  assert.ok(generated.sourceModule.includes("$providers"));
  assert.ok(
    generated.declarationSource.includes(
      'readonly plugin: "plugmatica.customer"',
    ),
  );
  assert.ok(
    generated.declarationSource.includes('readonly pluginVersion: "4.5.6"'),
  );
  assert.ok(
    generated.declarationSource.includes(
      'readonly ownerAnchors: readonly ["activity", "contacts"]',
    ),
  );
  assert.ok(
    generated.declarationSource.includes("readonly ownerAnchorsComplete: true"),
  );
  assert.ok(
    generated.declarationSource.includes(
      'readonly __contribution?: import("@plugmatica/core-sdk").StandardContributionFor<"tabs", "items">',
    ),
  );
  assert.ok(
    generated.documentation.includes("customer.detail.tabs.$points.items"),
  );

  const tabsItems = reference.targets.ui.find(
    (target) => target.surface === "tabs" && target.point === "items",
  )!;
  assert.equal(
    targetAccessPath("customer", tabsItems),
    "customer.detail.tabs.$points.items",
  );

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "plugmatica-targets-"));
  try {
    const output = path.join(temp, "extensions");
    const written = generateExtensionTargets({
      pluginKey: "plugmatica.customer",
      pluginVersion: "4.5.6",
      contract,
      outputDir: output,
      packageRoot: temp,
    });
    assert.ok(written.files);
    for (const file of Object.values(written.files!))
      assert.equal(fs.existsSync(file), true);
    assert.deepEqual(written.packageExport, {
      subpath: "./extensions",
      value: {
        types: "./extensions/index.d.ts",
        import: "./extensions/index.mjs",
        default: "./extensions/index.mjs",
      },
    });
    assert.deepEqual(
      JSON.parse(fs.readFileSync(written.files!.reference, "utf8")),
      reference,
    );

    // Every documented public target path must resolve to the very same token
    // emitted in the runtime namespace, across all four target kinds.
    const runtime = (await import(
      pathToFileURL(written.files!.module).href
    )) as Record<string, unknown>;
    const groups = [
      reference.targets.ui,
      reference.targets.operations,
      reference.targets.events,
      reference.targets.providers,
    ];
    for (const group of groups) {
      for (const token of group) {
        const access = targetAccessPath(written.namespace, token);
        const resolved = access
          .split(".")
          .reduce<unknown>(
            (current, segment) => (current as Record<string, unknown>)[segment],
            runtime,
          );
        // Parent targets are also namespaces: e.g. actions.before and
        // actions.after are child tokens on the same runtime object. Compare
        // the parent's own contract fields; every child is checked separately
        // by the loop over reference.targets.
        assert.ok(
          resolved && typeof resolved === "object",
          `${access} must resolve to a target`,
        );
        const ownFields = { ...(resolved as Record<string, unknown>) };
        delete ownFields.before;
        delete ownFields.after;
        assert.deepEqual(
          ownFields,
          token,
          `generated runtime target must match ${access}`,
        );
        assert.ok(written.documentation.includes(`\`${access}\``));
      }
    }

    const consumer = path.join(temp, "consumer.ts");
    const coreSdkShim = path.join(temp, "core-sdk-shim.d.ts");
    fs.writeFileSync(
      coreSdkShim,
      `declare module "@plugmatica/core-sdk" {\n` +
        `  export type StandardContributionFor<TSurface, TPoint> = unknown;\n` +
        `}\n`,
    );
    fs.writeFileSync(
      consumer,
      `import { customer } from "./extensions/index";\n` +
        `void customer.detail.tabs.$points.items;\n` +
        `void customer.detail.tabs.$operations.change;\n` +
        `void customer.detail.form.$points.fields;\n` +
        `void customer.detail.form.$points.fields.before;\n` +
        `void customer.detail.form.$points.fields.after;\n` +
        `void customer.detail.form.$points.actions;\n` +
        `void customer.detail.form.$points.actions.before;\n` +
        `void customer.detail.form.$points.actions.after;\n` +
        `void customer.$events.saved;\n` +
        `void customer.$providers.displayName;\n`,
    );
    assert.deepEqual(
      typeDiagnostics([consumer, written.files!.source, coreSdkShim]),
      [],
    );
    // Published packages normally expose index.d.ts rather than generated source.
    fs.rmSync(written.files!.source);
    assert.deepEqual(
      typeDiagnostics([consumer, written.files!.declarations, coreSdkShim]),
      [],
    );

    const changedContract = createCurrentExtensionContract({
      surfaces: [custom],
      events,
      providers,
    });
    generateExtensionTargets({
      pluginKey: "plugmatica.customer",
      pluginVersion: "5.0.0",
      contract: changedContract,
      outputDir: output,
    });
    fs.rmSync(path.join(output, "index.ts"));
    const diagnostics = typeDiagnostics([
      consumer,
      path.join(output, "index.d.ts"),
      coreSdkShim,
    ]);
    assert.ok(
      diagnostics.some((diagnostic) =>
        ts
          .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
          .includes("Property 'tabs' does not exist"),
      ),
      "removing a dependency target must make consuming TypeScript fail before runtime",
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  // Generation is deterministically ordered regardless of contract input ordering.
  const reordered = createCurrentExtensionContract({
    surfaces: [
      custom,
      standardSurfaceDefinition("form", "customer.detail.form"),
      anchoredTabs,
    ],
    providers: [...providers].reverse(),
    events: [...events].reverse(),
  });
  assert.equal(
    generateExtensionTargets({
      pluginKey: "plugmatica.customer",
      pluginVersion: "4.5.6",
      contract: reordered,
    }).sourceModule,
    generated.sourceModule,
  );

  // The real generated manifest must preserve independently referenced typed targets.
  const consumerRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-target-consumer-"),
  );
  try {
    const sourceDir = path.join(consumerRoot, "frontend", "src");
    fs.mkdirSync(path.join(sourceDir, "customer-extensions"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(sourceDir, "customer-extensions", "index.ts"),
      `
    export const customer = { detail: { tabs: { $points: { items: {
      __pmTarget: "ui", plugin: "plugmatica.customer", pluginVersion: "2.4.0",
      surface: "tabs", key: "customer.detail.tabs", point: "items",
      contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
    } } } } } as const;`,
    );
    fs.writeFileSync(
      path.join(sourceDir, "CustomerDocuments.ts"),
      `
    import { customer } from "./customer-extensions/index";
    import { defineExtension } from "@plugmatica/plugin-sdk";
    const CustomerDocuments = (_props: { context: any }) => null;
    export default defineExtension({ target: customer.detail.tabs.$points.items,
      module: "./CustomerDocuments", contribution: "customer-documents",
      order: 200, component: CustomerDocuments });`,
    );
    const manifestPath = path.join(consumerRoot, "manifest.source.json");
    const outputPath = path.join(consumerRoot, "manifest.json");
    const authored = {
      key: "plugmatica.documents",
      version: "1.0.0",
      dependencies: {
        plugins: [
          { key: "plugmatica.customer", version: "^2.0.0", required: true },
        ],
      },
      frontend: {
        entryPoint: "frontend/remoteEntry.js",
        moduleName: "plugmatica_documents",
        exposes: ["./CustomerDocuments"],
        extensionSurfaces: [],
        extensionEvents: [],
        extensionProviders: [],
        extensions: [],
      },
    };
    const build = (manifest: typeof authored, emitTargets = true) => {
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      return generatePluginManifest({
        sourceDir,
        manifestPath,
        outputPath,
        targets: { emit: emitTargets },
      });
    };
    const generatedManifest = build(authored);
    assert.deepEqual(generatedManifest.manifest.frontend?.extensions?.[0], {
      kind: "ui",
      key: "customer-documents",
      module: "./CustomerDocuments",
      order: 200,
      contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
      target: {
        plugin: "plugmatica.customer",
        surface: "tabs",
        key: "customer.detail.tabs",
        point: "items",
      },
    });
    assert.ok(
      generatedManifest.targetArtifacts?.files?.reference &&
        fs.existsSync(generatedManifest.targetArtifacts.files.reference),
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(outputPath, "utf8")).frontend.extensions[0],
      generatedManifest.manifest.frontend?.extensions?.[0],
    );
    const invalidCases: readonly (readonly [
      string,
      Partial<typeof authored>,
      string,
    ])[] = [
      [
        "dependency",
        { dependencies: { plugins: [] } },
        "missing_typed_target_dependency",
      ],
      [
        "version",
        {
          dependencies: {
            plugins: [
              { key: "plugmatica.customer", version: "^3.0.0", required: true },
            ],
          },
        },
        "typed_target_dependency_version_mismatch",
      ],
      [
        "expose",
        { frontend: { ...authored.frontend, exposes: [] } },
        "typed_extension_module_not_exposed",
      ],
    ];
    for (const [label, changes, code] of invalidCases) {
      const modified = { ...authored, ...changes };
      assert.throws(
        () => build(modified, false),
        (error: unknown) =>
          error instanceof PluginManifestGenerationError &&
          error.issues.some((issue) => issue.code === code),
        `typed target ${label} validation must fail before packaging`,
      );
    }
  } finally {
    fs.rmSync(consumerRoot, { recursive: true, force: true });
  }

  function typeDiagnostics(rootNames: string[]): readonly ts.Diagnostic[] {
    const program = ts.createProgram({
      rootNames,
      options: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
    });
    return ts.getPreEmitDiagnostics(program);
  }
});
