import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  pluginDevTargetComposePath,
  pluginDevTargetEndpoints,
} from "../dev-target";
import {
  auditBuiltDeclarationDependencies,
  auditPackageReleaseContract,
} from "./audit";

vitestTest("release — release contracts", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const frontendRoot = path.resolve(here, "../../../..");
  const current = auditPackageReleaseContract(frontendRoot);
  assert.deepEqual(
    current.issues,
    [],
    current.issues.map((item) => `${item.code}: ${item.message}`).join("\n"),
  );
  assert.deepEqual(auditBuiltDeclarationDependencies(frontendRoot), []);

  const fixture = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-release-contract-"),
  );
  try {
    fs.mkdirSync(path.join(fixture, "release"), { recursive: true });
    fs.mkdirSync(path.join(fixture, "packages", "public", "src"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(fixture, "packages", "private", "src"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(fixture, "release", "package-policy.json"),
      JSON.stringify({
        schemaVersion: 1,
        packages: {
          "@plugmatica/public": {
            path: "packages/public",
            classification: "public-plugin",
            exports: { ".": "public-plugin" },
          },
          "@plugmatica/private": {
            path: "packages/private",
            classification: "host-internal",
            exports: { ".": "host-internal" },
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(fixture, "packages", "public", "package.json"),
      JSON.stringify({
        name: "@plugmatica/public",
        version: "not-semver",
        private: true,
        exports: { ".": "./dist/index.js" },
        files: ["dist"],
        dependencies: { "@plugmatica/private": "workspace:*" },
      }),
    );
    fs.writeFileSync(
      path.join(fixture, "packages", "private", "package.json"),
      JSON.stringify({
        name: "@plugmatica/private",
        version: "1.0.0",
        private: true,
        exports: { ".": "./dist/index.js" },
      }),
    );

    const invalid = auditPackageReleaseContract(fixture);
    const codes = new Set(invalid.issues.map((item) => item.code));
    assert.ok(codes.has("public_package_private"));
    assert.ok(codes.has("public_package_version"));
    assert.ok(codes.has("workspace_protocol_leak"));
    assert.ok(codes.has("private_dependency_leak"));
    assert.ok(codes.has("missing_publish_config"));
    assert.ok(codes.has("missing_license"));
    assert.ok(codes.has("missing_readme"));
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }

  console.log("package release contract tests passed");
});

// The development Compose target is a shipped, source-less package asset.
vitestTest(
  "source-less developer target uses public images and stable ports",
  () => {
    const composePath = pluginDevTargetComposePath();
    assert.ok(fs.existsSync(composePath));
    const compose = fs.readFileSync(composePath, "utf8");
    for (const image of [
      "ghcr.io/plugmatica/runtime-api:beta",
      "ghcr.io/plugmatica/runtime-shell:beta",
      "ghcr.io/plugmatica/keycloak:beta",
    ])
      assert.ok(compose.includes(image), image);
    for (const forbidden of [
      "build:",
      "../../",
      "../oss",
      "../identity",
      "workspace:*",
    ])
      assert.ok(!compose.includes(forbidden), `source dependency ${forbidden}`);
    for (const variable of [
      "PLUGMATICA_DEV_RUNTIME_IMAGE",
      "PLUGMATICA_DEV_SHELL_IMAGE",
      "PLUGMATICA_DEV_KEYCLOAK_IMAGE",
    ])
      assert.ok(compose.includes(variable), variable);
    const endpoints = pluginDevTargetEndpoints();
    assert.equal(endpoints.runtimeApi, "http://localhost:5150");
    assert.equal(endpoints.shell, "http://localhost:8081");
    assert.equal(endpoints.keycloak, "http://localhost:8080");
  },
);
