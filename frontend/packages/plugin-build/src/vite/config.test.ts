import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "vite";

import {
  definePlugmaticaPluginConfig,
  PLUGMATICA_FRONTEND_POLICY,
  plugmaticaFederationShared,
} from "../vite";
import { plugmaticaRemoteFederationPolicy } from "./remote-policy";

vitestTest("vite — config contracts", async () => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-vite-preset-"),
  );
  try {
    fs.mkdirSync(path.join(root, "frontend", "src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "frontend", "package.json"),
      JSON.stringify({
        name: "@example/preset",
        version: "1.0.0",
        type: "module",
      }),
    );
    fs.writeFileSync(
      path.join(root, "frontend", "src", "Page.tsx"),
      "export default function Page(){ return null; }\n",
    );
    fs.writeFileSync(
      path.join(root, "manifest.source.json"),
      JSON.stringify({
        key: "example.preset",
        version: "1.0.0",
        frontend: {
          entryPoint: "frontend/remoteEntry.js",
          moduleName: "example_preset",
          exposes: ["./Page"],
        },
      }),
    );

    const config = definePlugmaticaPluginConfig({ root });
    assert.equal(config.root, path.join(root, "frontend"));
    assert.equal(
      config.build?.target,
      PLUGMATICA_FRONTEND_POLICY.browserTarget,
    );
    assert.equal(config.build?.sourcemap, true);
    assert.equal(
      config.define?.["process.env.NODE_ENV"],
      JSON.stringify(process.env.NODE_ENV ?? "production"),
      "browser plugin builds must inline NODE_ENV instead of leaking Node's process global",
    );
    // A source-less remote must only advertise packages installed by that
    // consumer. The host owns the complete share scope, but asking federation to
    // prebuild absent fallback packages makes clean external builds fail.
    assert.deepEqual(config.resolve?.dedupe, ["react", "react-dom"]);

    const emptyRemotePolicy = plugmaticaRemoteFederationPolicy(
      path.join(root, "frontend"),
    );
    assert.equal(emptyRemotePolicy.shared["react-hook-form"], undefined);
    assert.equal(emptyRemotePolicy.shared["react-hook-form/"], undefined);
    assert.equal(emptyRemotePolicy.shared["@plugmatica/ui-kit"], undefined);
    assert.equal(
      emptyRemotePolicy.shared["@plugmatica/ui-kit/host"],
      undefined,
    );
    assert.equal(
      emptyRemotePolicy.shared["@plugmatica/ui-kit/semantic"],
      undefined,
    );
    assert.equal(emptyRemotePolicy.shared["@plugmatica/plugin-sdk"], undefined);
    assert.equal(emptyRemotePolicy.shared["@plugmatica/graph"], undefined);
    assert.equal(emptyRemotePolicy.shared["@plugmatica/data-viz"], undefined);
    assert.equal(emptyRemotePolicy.shared["@xyflow/react"], undefined);

    for (const packageName of [
      "react-hook-form",
      "@plugmatica/i18n",
      "@plugmatica/plugin-sdk",
      "@plugmatica/ui-kit",
      "@plugmatica/graph",
      "@plugmatica/data-viz",
      "@xyflow/react",
    ]) {
      const packageRoot = path.join(
        root,
        "frontend",
        "node_modules",
        packageName,
      );
      fs.mkdirSync(packageRoot, { recursive: true });
      fs.writeFileSync(
        path.join(packageRoot, "package.json"),
        JSON.stringify({ name: packageName, version: "1.0.0" }),
      );
    }
    const installedRemotePolicy = plugmaticaRemoteFederationPolicy(
      path.join(root, "frontend"),
    );
    assert.equal(
      installedRemotePolicy.shared["react-hook-form"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["react-hook-form/"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/ui-kit"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/ui-kit/host"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/ui-kit/semantic"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/plugin-sdk"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/graph"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/data-viz"]?.singleton,
      true,
    );
    assert.equal(
      installedRemotePolicy.shared["@xyflow/react"]?.singleton,
      true,
    );
    assert.ok(installedRemotePolicy.dedupe.includes("react-hook-form"));
    assert.ok(installedRemotePolicy.dedupe.includes("@plugmatica/ui-kit"));
    assert.ok(installedRemotePolicy.dedupe.includes("@plugmatica/graph"));
    assert.ok(installedRemotePolicy.dedupe.includes("@plugmatica/data-viz"));
    assert.ok(installedRemotePolicy.dedupe.includes("@xyflow/react"));

    const shared = plugmaticaFederationShared();
    assert.equal(shared.react?.singleton, true);
    assert.equal(shared["@tanstack/react-query"]?.singleton, true);
    assert.equal(shared["@xyflow/react"]?.singleton, true);
    assert.equal(shared["@plugmatica/graph"]?.singleton, true);
    assert.equal(
      shared["@plugmatica/graph"]?.requiredVersion,
      PLUGMATICA_FRONTEND_POLICY.packages["@plugmatica/graph"],
    );
    assert.equal(
      installedRemotePolicy.shared["@plugmatica/graph"]?.requiredVersion,
      shared["@plugmatica/graph"]?.requiredVersion,
    );
    assert.equal(
      shared["@plugmatica/plugin-sdk"]?.allowNodeModulesSuffixMatch,
      true,
    );
    assert.equal(
      plugmaticaFederationShared({ includeReactQuery: false })[
        "@tanstack/react-query"
      ],
      undefined,
    );
    assert.equal(
      plugmaticaFederationShared({ includeDataViz: false })[
        "@plugmatica/data-viz"
      ],
      undefined,
    );

    // Exercise Vite's library-entry normalization with the preset's real build
    // options and resolver. This intentionally isolates entry resolution from
    // manifest compilation and federation, which have separate integration gates.
    const entryPlugin = config.plugins?.find(
      (plugin) =>
        plugin &&
        typeof plugin === "object" &&
        "name" in plugin &&
        plugin.name === "plugmatica-virtual-plugin-entry",
    );
    const chartBoundaryPlugin = config.plugins?.find(
      (plugin) =>
        plugin &&
        typeof plugin === "object" &&
        "name" in plugin &&
        plugin.name === "plugmatica-data-viz-boundary",
    ) as
      | { resolveId?: (source: string, importer?: string) => unknown }
      | undefined;
    assert.ok(
      chartBoundaryPlugin?.resolveId,
      "preset must enforce the Data Viz engine boundary",
    );
    assert.throws(
      () =>
        chartBoundaryPlugin.resolveId!(
          "echarts/core",
          path.join(root, "frontend", "src", "Page.tsx"),
        ),
      /must not import 'echarts\/core' directly/,
    );
    assert.throws(
      () =>
        chartBoundaryPlugin.resolveId!(
          "echarts-for-react/lib/core",
          path.join(root, "frontend", "src", "Page.tsx"),
        ),
      /must not import 'echarts-for-react\/lib\/core' directly/,
    );
    assert.throws(
      () =>
        chartBoundaryPlugin.resolveId!(
          "zrender/lib/core",
          path.join(root, "frontend", "src", "Page.tsx"),
        ),
      /must not import 'zrender\/lib\/core' directly/,
    );
    assert.throws(
      () =>
        chartBoundaryPlugin.resolveId!(
          "@plugmatica/data-viz/src/internal/engine",
          path.join(root, "frontend", "src", "Page.tsx"),
        ),
      /must not import private Data Viz subpath/,
    );
    assert.equal(
      chartBoundaryPlugin.resolveId!(
        "@plugmatica/data-viz/styles.css",
        path.join(root, "frontend", "src", "Page.tsx"),
      ),
      null,
    );
    assert.ok(entryPlugin, "preset must register its virtual entry resolver");
    const result = await build({
      ...config,
      configFile: false,
      logLevel: "silent",
      plugins: [entryPlugin],
      build: { ...config.build, write: false },
    });
    const outputs = Array.isArray(result) ? result : [result];
    assert.ok(
      outputs.some(
        (output) =>
          "output" in output &&
          output.output.some(
            (chunk) =>
              chunk.type === "chunk" &&
              chunk.isEntry &&
              chunk.facadeModuleId === "\0virtual:plugmatica-plugin-entry",
          ),
      ),
      "Vite must emit the virtual entry without requiring an on-disk entry file",
    );

    assert.throws(
      () =>
        definePlugmaticaPluginConfig({
          root,
          exposes: { "./NotDeclared": "./src/Page.tsx" },
        }),
      /not declared in manifest\.frontend\.exposes/,
    );

    const manifestPath = path.join(root, "manifest.source.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.frontend.entryPoint = "frontend/custom.js";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.throws(
      () => definePlugmaticaPluginConfig({ root }),
      /supported Vite preset emits/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log("plugin Vite preset tests passed");
});
