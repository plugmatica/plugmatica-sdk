import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { forbidDirectChartEngineImports } from "./chart-engine-boundary";
import { plugmaticaRemoteFederationPolicy } from "./remote-policy";
import { plugmaticaFederationShared } from "./shared";

function withFrontend(run: (root: string) => void): void {
  const temp = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-chart-boundary-"),
  );
  try {
    const root = path.join(temp, "frontend");
    fs.mkdirSync(root, { recursive: true });
    run(root);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function installPackage(
  directory: string,
  name: string,
  file = "dist/index.js",
): string {
  fs.mkdirSync(path.join(directory, path.dirname(file)), { recursive: true });
  fs.writeFileSync(
    path.join(directory, "package.json"),
    JSON.stringify({ name, version: "0.1.0" }),
  );
  const importer = path.join(directory, file);
  fs.writeFileSync(importer, "export {};\n");
  return importer;
}

function resolver(root: string) {
  const hook = forbidDirectChartEngineImports(root).resolveId;
  assert.equal(typeof hook, "function");
  return hook as (source: string, importer?: string) => unknown;
}

test("chart boundary rejects plugin imports and private Data Viz paths", () =>
  withFrontend((root) => {
    const resolve = resolver(root);
    const source = path.join(root, "src", "Page.tsx");
    for (const specifier of [
      "echarts",
      "echarts/features",
      "echarts-for-react/lib/core",
      "zrender",
      "zrender/lib/core",
    ]) {
      assert.throws(
        () => resolve(specifier, source),
        /must not import .* directly/,
      );
      assert.throws(
        () => resolve(specifier, `${source}?import`),
        /must not import .* directly/,
      );
    }
    assert.throws(
      () => resolve("@plugmatica/data-viz/src/internal/engine", source),
      /private Data Viz subpath/,
    );
    assert.equal(resolve("@plugmatica/data-viz", source), null);
    assert.equal(resolve("@plugmatica/data-viz/styles.css", source), null);
    assert.equal(
      resolve("echarts/features", `${root}-other/src/Page.tsx`),
      null,
      "a sibling with a common path prefix is not within the plugin root",
    );
    assert.equal(resolve("echarts/features", "\0virtual:fixture"), null);
  }));

test("chart boundary recognizes actual installed Data Viz and renderer owners in npm and pnpm layouts", () =>
  withFrontend((root) => {
    const resolve = resolver(root);
    const npm = path.join(root, "node_modules");
    const dataViz = installPackage(
      path.join(npm, "@plugmatica/data-viz"),
      "@plugmatica/data-viz",
      "dist/engine-IBOKWAO6.js",
    );
    assert.equal(resolve("echarts/features", dataViz), null);
    assert.equal(resolve("echarts/core", `${dataViz}?v=123`), null);
    const pnpm = path.join(npm, ".pnpm", "echarts@6.1.0", "node_modules");
    const echarts = installPackage(
      path.join(pnpm, "echarts"),
      "echarts",
      "lib/chart/bar.js",
    );
    const zrender = installPackage(
      path.join(npm, "zrender"),
      "zrender",
      "lib/core.js",
    );
    assert.equal(resolve("zrender/lib/core", echarts), null);
    assert.equal(resolve("echarts/core", echarts), null);
    assert.equal(resolve("zrender/lib/core", zrender), null);
    assert.throws(
      () => resolve("echarts-for-react", dataViz),
      /must not import .* directly/,
    );
    assert.throws(
      () => resolve("echarts/core", zrender),
      /must not import .* directly/,
    );
    assert.throws(
      () => resolve("@plugmatica/data-viz/src/internal/engine", dataViz),
      /private Data Viz subpath/,
    );
  }));

test("chart boundary does not grant renderer exemptions to lookalikes or other installed dependencies", () =>
  withFrontend((root) => {
    const resolve = resolver(root);
    const npm = path.join(root, "node_modules");
    const impostor = installPackage(
      path.join(npm, "@plugmatica/data-viz-lookalike"),
      "@plugmatica/data-viz",
    );
    const other = installPackage(
      path.join(npm, "other-charts"),
      "other-charts",
    );
    const spoof = installPackage(
      path.join(npm, "@plugmatica/data-viz"),
      "not-data-viz",
    );
    const nested = installPackage(
      path.join(npm, "@plugmatica/data-viz/node_modules/another"),
      "another",
    );
    for (const importer of [
      impostor,
      other,
      spoof,
      nested,
      path.join(root, "src/@plugmatica/data-viz/dist/engine.js"),
    ]) {
      assert.throws(
        () => resolve("echarts/features", importer),
        /must not import .* directly/,
      );
    }
    // A claimed package path alone is insufficient, even if its manifest exists.
    fs.writeFileSync(
      path.join(npm, "@plugmatica/data-viz/package.json"),
      JSON.stringify({ name: "@plugmatica/data-viz" }),
    );
    assert.throws(
      () =>
        resolve(
          "echarts/features",
          path.join(npm, "@plugmatica/data-viz/dist/missing.js"),
        ),
      /must not import .* directly/,
    );
  }));

test("remote Data Viz is host-provided without a renderer fallback; host shares remain unchanged", () =>
  withFrontend((root) => {
    assert.equal(
      plugmaticaRemoteFederationPolicy(root).shared["@plugmatica/data-viz"],
      undefined,
    );
    const npm = path.join(root, "node_modules");
    installPackage(
      path.join(npm, "@plugmatica/data-viz"),
      "@plugmatica/data-viz",
    );
    installPackage(path.join(npm, "@plugmatica/ui-kit"), "@plugmatica/ui-kit");
    const host = plugmaticaFederationShared();
    const remote = plugmaticaRemoteFederationPolicy(root);
    assert.deepEqual(remote.shared["@plugmatica/data-viz"], {
      ...host["@plugmatica/data-viz"],
      import: false,
    });
    assert.ok(remote.dedupe.includes("@plugmatica/data-viz"));
    assert.equal(
      Object.hasOwn(host["@plugmatica/data-viz"]!, "import"),
      false,
      "host must remain a provider",
    );
    assert.deepEqual(
      remote.shared["@plugmatica/ui-kit"],
      host["@plugmatica/ui-kit"],
    );
    assert.deepEqual(remote.shared.react, host.react);
  }));
