// Release-only independent npm consumer. No workspace links or overrides.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  sdk,
  sdkNames,
  uiNames,
  manifest,
  json,
  cleanEnv,
  registry,
} from "./_internal/registry.mjs";
import {
  archiveName,
  readCandidate,
  waitForPublished,
} from "./release-candidate.mjs";
import { validateLicences } from "./verify-security.mjs";

const [mode, directory, ...rest] = process.argv.slice(2);
assert(
  ["packed", "published"].includes(mode) && directory && !rest.length,
  "Usage: verify-release-consumer.mjs packed|published candidate-directory",
);
const candidateDir = path.resolve(directory);
const { releases } = readCandidate(
  candidateDir,
  process.env.GITHUB_SHA,
  process.env.CANDIDATE_DIGEST,
);
if (mode === "published") await waitForPublished(releases);
const temporary = fs.mkdtempSync(
  path.join(os.tmpdir(), "plugmatica-sdk-consumer-"),
);
try {
  const project = fs.realpathSync(temporary);
  const env = cleanEnv();
  for (const key of Object.keys(env))
    if (/^(NODE_ENV|VITEST.*|JEST_WORKER_ID)$/i.test(key)) delete env[key];
  const run = (command, args, cwd = project, capture = false) =>
    execFileSync(command, args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
      maxBuffer: 32 * 1024 * 1024,
    });
  const root = json(path.join(sdk, "package.json"));
  const dependencies = Object.fromEntries(
    [...uiNames, "react", "react-dom", "react-hook-form"].map((name) => [
      name,
      root.devDependencies[name],
    ]),
  );
  for (const name of sdkNames) {
    const release = releases[name];
    dependencies[name] =
      mode === "packed"
        ? `file:${path.join(candidateDir, archiveName(name, release.version))}`
        : release.version;
  }
  // Test the supported optional federation host and testing peers as well.
  Object.assign(
    dependencies,
    manifest("@plugmatica/plugin-testing").peerDependencies,
  );
  dependencies.react = root.devDependencies.react;
  dependencies["react-dom"] = root.devDependencies["react-dom"];
  dependencies.vite = manifest(
    "@plugmatica/plugin-build",
  ).peerDependencies.vite;
  const devDependencies = Object.fromEntries(
    ["typescript", "@types/node", "@types/react", "@types/react-dom"].map(
      (name) => [name, root.devDependencies[name]],
    ),
  );
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify(
      {
        name: "sdk-release-consumer",
        private: true,
        type: "module",
        dependencies,
        devDependencies,
      },
      null,
      2,
    ),
  );
  run("npm", [
    "install",
    "--strict-peer-deps",
    "--no-audit",
    "--no-fund",
    "--prefer-online",
    `--registry=${registry}`,
  ]);
  const lock = json(path.join(project, "package-lock.json")).packages;
  assert(lock && typeof lock === "object");
  for (const [location, entry] of Object.entries(lock)) {
    if (location === "") continue;
    assert(
      !entry.link && location.startsWith("node_modules/"),
      `Unexpected linked dependency: ${location}`,
    );
    const name = location.slice("node_modules/".length);
    const release = releases[name];
    if (release && mode === "packed")
      assert(
        entry.resolved?.startsWith("file:"),
        `Expected local candidate: ${name}`,
      );
    else
      assert(
        entry.resolved?.startsWith(registry),
        `Non-registry dependency: ${location}`,
      );
    assert(
      /^sha(?:512|1)-/.test(entry.integrity ?? ""),
      `Missing integrity: ${location}`,
    );
    for (const owned of [...sdkNames, ...uiNames])
      if (location.endsWith(`/node_modules/${owned}`))
        throw new Error(`Duplicate Plugmatica dependency: ${location}`);
  }
  const modules = path.join(project, "node_modules");
  const imports = [];
  for (const name of [...uiNames, ...sdkNames]) {
    const installedRoot = path.join(modules, name);
    assert.equal(
      fs.realpathSync(installedRoot),
      installedRoot,
      `Linked package: ${name}`,
    );
    const installed = json(path.join(installedRoot, "package.json"));
    assert.equal(installed.name, name);
    assert.equal(
      installed.version,
      releases[name]?.version ?? root.devDependencies[name],
    );
    if (!releases[name]) continue;
    assert.equal(
      lock[`node_modules/${name}`].integrity,
      releases[name].integrity,
      `Candidate bytes differ: ${name}`,
    );
    assert.deepEqual(installed.exports, manifest(name).exports);
    for (const [subpath, target] of Object.entries(installed.exports)) {
      if (typeof target === "object")
        imports.push(
          `import * as sdk${imports.length} from ${JSON.stringify(name + (subpath === "." ? "" : subpath.slice(1)))};`,
        );
    }
  }
  // Check that all SDK declarations resolve from actual installed packages.
  const bin = (name) => path.join(modules, ".bin", name);
  fs.writeFileSync(
    path.join(project, "sdk-imports.ts"),
    imports.join("\n") + "\n",
  );
  run(bin("tsc"), [
    "--noEmit",
    "--skipLibCheck",
    "--strict",
    "--target",
    "ES2022",
    "--module",
    "ESNext",
    "--moduleResolution",
    "Bundler",
    "sdk-imports.ts",
  ]);
  // Exercise the real CLI and packaged starter, not a source-tree import.
  const catalogue = JSON.parse(
    run(bin("plugmatica"), ["templates", "--json"], project, true),
  );
  assert.equal(catalogue.templates.length, 12);
  run(bin("plugmatica-plugin-build"), ["templates", "--json"], project, true);
  run(bin("plugmatica"), [
    "create",
    "sample-plugin",
    "--template",
    "frontend-minimal",
  ]);
  const frontend = path.join(project, "sample-plugin/frontend");
  run(bin("tsc"), ["-p", "tsconfig.json", "--noEmit"], frontend);
  run(bin("vite"), ["build"], frontend);
  assert(
    fs.statSync(path.join(frontend, "dist/remoteEntry.js")).isFile(),
    "Packaged starter did not emit the remote",
  );
  // The consumer resolves its own dependency graph; the SDK override is absent.
  const paths = run(
    "npm",
    ["ls", "--all", "--omit=dev", "--parseable"],
    project,
    true,
  )
    .trim()
    .split(/\r?\n/);
  const licences = Object.create(null);
  for (const directory of new Set(paths)) {
    if (directory === project) continue;
    const physical = fs.realpathSync(directory);
    assert(
      physical.startsWith(modules + path.sep),
      `Dependency outside consumer: ${directory}`,
    );
    const m = json(path.join(physical, "package.json"));
    (licences[typeof m.license === "string" ? m.license : "UNKNOWN"] ??=
      []).push({ name: m.name, version: m.version });
  }
  validateLicences(
    licences,
    json(path.join(sdk, "release/dependency-licence-policy.json")),
  );
  run("npm", [
    "audit",
    "--omit=dev",
    "--audit-level=low",
    `--registry=${registry}`,
  ]);
  if (mode === "published")
    run("npm", ["audit", "signatures", "--omit=dev", `--registry=${registry}`]);
  readCandidate(
    candidateDir,
    process.env.GITHUB_SHA,
    process.env.CANDIDATE_DIGEST,
  );
  console.log(
    `Independent ${mode} SDK consumer PASS: six packages, declarations, CLI, starter build, production audit and licences.`,
  );
} finally {
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 3 });
}
