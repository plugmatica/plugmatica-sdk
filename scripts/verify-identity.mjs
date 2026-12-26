import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  auditDependencyIdentity,
  DEPENDENCIES,
} from "../frontend/scripts/vitest/dependency-identity.mjs";
const SDK_FRONTEND_OWNERS = [
  "core-sdk",
  "plugin-sdk",
  "plugin-build",
  "plugin-testing",
  "plugin-query",
  "blocks",
];
const UI_ARTIFACT_NAMES = [
  "@plugmatica/semantic-contracts",
  "@plugmatica/i18n",
  "@plugmatica/ui-kit",
  "@plugmatica/data-viz",
  "@plugmatica/graph",
];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const owners = SDK_FRONTEND_OWNERS.map((name) => `frontend/packages/${name}`);
for (const owner of owners)
  assert(
    fs.existsSync(path.join(root, owner, "package.json")),
    `Missing SDK identity input: ${owner}`,
  );
const result = auditDependencyIdentity(root, owners);
assert.equal(result.observations.length, owners.length);
assert.deepEqual(result.issues, [], result.issues.join("\n"));
const rootRequire = createRequire(path.join(root, "package.json"));
const canonical = Object.fromEntries(
  DEPENDENCIES.map((name) => [
    name,
    fs.realpathSync(rootRequire.resolve(name)),
  ]),
);
for (const observation of result.observations)
  for (const name of DEPENDENCIES) {
    if (observation.packages[name])
      assert.equal(
        observation.packages[name].entry,
        canonical[name],
        `${observation.owner}: divergent ${name}`,
      );
  }
// Registry UI packages do not install their source-only dev dependencies. Probe
// actual runtime/peer declarations, not their retained package dev metadata.
for (const name of UI_ARTIFACT_NAMES) {
  const manifestFile = path.join(root, "node_modules", name, "package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const requireFromUi = createRequire(fs.realpathSync(manifestFile));
  for (const dep of DEPENDENCIES) {
    if (
      !["dependencies", "peerDependencies", "optionalDependencies"].some(
        (group) => Object.hasOwn(manifest[group] ?? {}, dep),
      )
    )
      continue;
    assert.equal(
      fs.realpathSync(requireFromUi.resolve(dep)),
      canonical[dep],
      `${name}: divergent physical ${dep}`,
    );
  }
}
console.log(
  `SDK frontend physical React/RHF identity PASS (${owners.length} SDK and ${UI_ARTIFACT_NAMES.length} UI package observations).`,
);
// Cross-owner packages must resolve to the approved registry installation,
// never to the neighbouring UI source submodule or a second SDK instance.
const { physicalPackage, json, manifest, sdkNames, uiNames } =
  await import("./_internal/registry.mjs");
const { pathToFileURL } = await import("node:url");
const rootManifest = json(path.join(root, "package.json"));
const packagePolicy = json(
  path.join(root, "frontend/release/package-policy.json"),
).packages;
const registryRoots = Object.fromEntries(
  uiNames.map((name) => {
    const dir = physicalPackage(rootRequire, name);
    assert(
      dir.startsWith(
        path.join(fs.realpathSync(root), "node_modules") + path.sep,
      ),
      `${name}: must resolve from SDK registry installation`,
    );
    const installed = json(path.join(dir, "package.json"));
    assert.equal(
      installed.version,
      rootManifest.devDependencies[name],
      `${name}: version drift`,
    );
    assert.deepEqual(
      Object.keys(installed.exports).sort(),
      Object.keys(packagePolicy[name].exports).sort(),
      `${name}: UI export contract drift`,
    );
    return [name, dir];
  }),
);
const ownRoots = Object.fromEntries(
  sdkNames.map((name) => [
    name,
    fs.realpathSync(path.join(root, "frontend/packages", name.split("/")[1])),
  ]),
);
const roots = { ...registryRoots, ...ownRoots };
for (const [name, dir] of Object.entries(roots)) {
  const m = json(path.join(dir, "package.json")),
    req = createRequire(path.join(dir, "package.json"));
  for (const dep of Object.keys(roots))
    if (
      [
        "dependencies",
        "peerDependencies",
        "optionalDependencies",
        ...(sdkNames.includes(name) ? ["devDependencies"] : []),
      ].some((group) => Object.hasOwn(m[group] ?? {}, dep))
    ) {
      assert.equal(
        physicalPackage(req, dep),
        roots[dep],
        `${name}: divergent physical ${dep}`,
      );
    }
}
const semantic = await import(
  pathToFileURL(
    path.join(registryRoots["@plugmatica/semantic-contracts"], "dist/index.js"),
  ).href
);
const core = await import(
  pathToFileURL(path.join(ownRoots["@plugmatica/core-sdk"], "dist/index.js"))
    .href
);
assert(Object.keys(semantic).length > 0, "Missing semantic exports");
for (const name of Object.keys(semantic))
  assert.equal(
    core[name],
    semantic[name],
    `Core must re-export the canonical semantic value: ${name}`,
  );
console.log(
  `SDK registry UI and same-owner resolution PASS; ${Object.keys(semantic).length} canonical runtime exports retain identity.`,
);
