import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { PLUGMATICA_FRONTEND_POLICY } from "../platformPolicy";
import {
  PLUGMATICA_FEDERATION_SHARED_VERSIONS,
  plugmaticaFederationShared,
  plugmaticaFederationDedupe,
} from "./shared";

const frontend = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

test("shared release ranges reuse the platform owner and match each current public package", () => {
  const packagePolicy = JSON.parse(
    fs.readFileSync(path.join(frontend, "release/package-policy.json"), "utf8"),
  );
  const shared = plugmaticaFederationShared();
  for (const [name, requiredVersion] of Object.entries(
    PLUGMATICA_FEDERATION_SHARED_VERSIONS,
  )) {
    assert.equal(
      requiredVersion,
      PLUGMATICA_FRONTEND_POLICY.packages[
        name as keyof typeof PLUGMATICA_FRONTEND_POLICY.packages
      ],
      name,
    );
    assert.equal(shared[name]?.requiredVersion, requiredVersion, name);
    assert.equal(shared[name]?.singleton, true, name);
    assert(plugmaticaFederationDedupe().includes(name), name);
    if (name.startsWith("@plugmatica/")) {
      const manifest = JSON.parse(
        fs.readFileSync(
          path.join(
            frontend,
            packagePolicy.packages[name].path,
            "package.json",
          ),
          "utf8",
        ),
      );
      assert.equal(
        requiredVersion,
        `^${manifest.version}`,
        `${name}: release-branch range drifted from its package`,
      );
    }
  }
});

test("shared subpaths use the exact owner range and optional peers remain optional", () => {
  const shared = plugmaticaFederationShared();
  for (const [alias, owner] of [
    ["react/", "react"],
    ["react-dom/", "react-dom"],
    ["react-hook-form/", "react-hook-form"],
    ["@plugmatica/ui-kit/host", "@plugmatica/ui-kit"],
    ["@plugmatica/ui-kit/semantic", "@plugmatica/ui-kit"],
  ])
    assert.deepEqual(shared[alias!], shared[owner!]);
  const options = { includeReactQuery: false, includeDataViz: false };
  for (const name of ["@tanstack/react-query", "@plugmatica/data-viz"]) {
    assert.equal(plugmaticaFederationShared(options)[name], undefined);
    assert(!plugmaticaFederationDedupe(options).includes(name));
  }
});

test("federation package declarations match the release policy", () => {
  const federation = "@module-federation/enhanced";
  const expected = PLUGMATICA_FRONTEND_POLICY.packages[federation];
  for (const owner of ["plugin-sdk", "plugin-testing"]) {
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(frontend, "packages", owner, "package.json"),
        "utf8",
      ),
    );
    assert.equal(manifest.peerDependencies[federation], expected, owner);
    assert.equal(manifest.devDependencies[federation], expected, owner);
    assert.equal(
      manifest.peerDependenciesMeta?.[federation]?.optional ?? false,
      owner === "plugin-sdk",
      owner,
    );
  }
  const build = JSON.parse(
    fs.readFileSync(
      path.join(frontend, "packages/plugin-build/package.json"),
      "utf8",
    ),
  );
  assert.equal(
    build.dependencies["@module-federation/vite"],
    PLUGMATICA_FRONTEND_POLICY.packages["@module-federation/vite"],
  );
});
