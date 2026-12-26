import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  parsePluginBuildCliCommand,
  renderPluginBuildCliCommandHelp,
  renderPluginBuildCliRootHelp,
  resolvePluginBuildCliCommand,
} from "./runtime";
import { PLUGIN_BUILD_CLI_SPEC } from "./spec";

vitestTest("cli — spec contracts", async () => {
  assert.equal(
    new Set(PLUGIN_BUILD_CLI_SPEC.map((command) => command.id)).size,
    PLUGIN_BUILD_CLI_SPEC.length,
  );
  assert.equal(
    new Set(PLUGIN_BUILD_CLI_SPEC.map((command) => command.path.join(" ")))
      .size,
    PLUGIN_BUILD_CLI_SPEC.length,
  );

  for (const command of PLUGIN_BUILD_CLI_SPEC) {
    assert(
      command.summary.trim().length > 0,
      `${command.id} must have a summary`,
    );
    assert(
      command.examples?.length,
      `${command.id} must have at least one canonical example`,
    );
    const optionNames = (command.options ?? []).map((option) => option.name);
    assert.equal(
      new Set(optionNames).size,
      optionNames.length,
      `${command.id} has duplicate options`,
    );
    for (const option of command.options ?? []) {
      assert(
        option.description.trim().length > 0,
        `${command.id} --${option.name} must be documented`,
      );
    }
  }

  // Exercise the same parser and defaults for every public command without
  // duplicating resolve/parse boilerplate in each contract assertion.
  function checkCommand(
    args: string[],
    id: string,
    expectedOptions: Record<string, string | undefined>,
    expectedPositionals?: string[],
  ) {
    const { spec, rest } = resolvePluginBuildCliCommand(args);
    assert.equal(spec.id, id);
    const parsed = parsePluginBuildCliCommand(spec, rest);
    for (const [option, value] of Object.entries(expectedOptions)) {
      assert.equal(parsed.options[option], value, `${id} --${option}`);
    }
    if (expectedPositionals)
      assert.deepEqual(parsed.positionals, expectedPositionals);
    return spec;
  }

  checkCommand(["--manifest", "manifest.source.json"], "build", {
    manifest: "manifest.source.json",
    "default-locale": "en-GB",
  });
  const workflowInspect = checkCommand(
    ["workflow", "inspect", "--package", "dist/plugin", "--require-ui"],
    "workflow-inspect",
    { package: "dist/plugin", "require-ui": "true" },
  );
  assert.equal(
    parsePluginBuildCliCommand(workflowInspect, []).options.package,
    "dist/plugin",
  );
  checkCommand(["templates", "--json"], "templates", { json: "true" });
  const create = checkCommand(
    ["create", "./orders", "--template", "full-stack-minimal"],
    "create",
    { template: "full-stack-minimal", "target-contract-version": undefined },
    ["./orders"],
  );
  const backendBuild = checkCommand(
    ["backend", "build", "--previous-descriptor", "previous.json"],
    "backend-build",
    { profile: "release", "previous-descriptor": "previous.json" },
  );
  assert.equal(
    parsePluginBuildCliCommand(backendBuild, ["--profile", "debug"]).options
      .profile,
    "debug",
  );
  checkCommand(["package", "--out", "dist/release"], "package", {
    out: "dist/release",
  });
  checkCommand(["install", "--bundle-root", "/tmp/plugins"], "install", {
    "bundle-root": "/tmp/plugins",
  });
  checkCommand(["dev", "up"], "dev-up", { project: "plugmatica-plugin-dev" });
  checkCommand(["dev", "stop"], "dev-stop", {
    project: "plugmatica-plugin-dev",
  });
  checkCommand(["dev", "reset"], "dev-reset", {
    project: "plugmatica-plugin-dev",
  });
  checkCommand(["backend", "describe"], "backend-describe", {
    root: ".",
    manifest: "manifest.source.json",
    "descriptor-out": "backend/descriptor.json",
  });
  checkCommand(["i18n", "doctor"], "i18n-doctor", {
    manifest: "manifest.source.json",
    "default-locale": "en-GB",
  });
  checkCommand(["i18n", "fix", "--dry-run"], "i18n-fix", {
    manifest: "manifest.source.json",
    "default-locale": "en-GB",
    "dry-run": "true",
  });
  checkCommand(["dev", "install", "--package", "dist/plugin"], "dev-install", {
    package: "dist/plugin",
    username: "plugmatica-admin",
    password: "plugmatica-dev-admin",
  });
  checkCommand(
    ["dev", "logs", "--service", "runtime-api", "--follow"],
    "dev-logs",
    {
      service: "runtime-api",
      follow: "true",
    },
  );
  checkCommand(
    ["extensions", "fix", "--manifest", "manifest.source.json", "--dry-run"],
    "extensions-fix",
    {
      manifest: "manifest.source.json",
      "dry-run": "true",
    },
  );
  const contract = checkCommand(
    [
      "contract",
      "check",
      "--src",
      "frontend/src",
      "--manifest",
      "manifest.source.json",
    ],
    "contract-check",
    { src: "frontend/src", manifest: "manifest.source.json" },
  );

  assert.throws(
    () =>
      parsePluginBuildCliCommand(create, ["./orders", "--profile", "minimal"]),
    /Unknown option/,
  );
  assert.throws(
    () => parsePluginBuildCliCommand(create, ["./orders", "--not-real"]),
    /Unknown option/,
  );
  assert.throws(
    () => parsePluginBuildCliCommand(contract, ["--src", "frontend/src"]),
    /Missing --manifest/,
  );

  assert.match(renderPluginBuildCliRootHelp(), /templates/);
  assert.match(renderPluginBuildCliRootHelp(), /contract check/);
  assert.match(
    renderPluginBuildCliCommandHelp(contract),
    /--repository-baseline/,
  );
  assert.match(renderPluginBuildCliCommandHelp(contract), /--strict/);

  const packageRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
  );
  const packageReadme = fs.readFileSync(
    path.join(packageRoot, "README.md"),
    "utf8",
  );
  assert.doesNotMatch(
    packageReadme,
    /--dependency-(?:package|plugin-key|namespace|target)/,
  );
  assert.match(packageReadme, /--target-surface tabs/);
  assert.match(packageReadme, /extensionTarget\.ui\(\.\.\.\)/);

  console.log(
    `plugin-build CLI specification tests passed (${PLUGIN_BUILD_CLI_SPEC.length} commands)`,
  );
});
