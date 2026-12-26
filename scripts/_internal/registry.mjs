// SDK-owned registry and package helpers. Read-only; no publication or local dependency overrides.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
export const sdk = fileURLToPath(new URL("../../", import.meta.url));
export const registry = "https://registry.npmjs.org/";
export const sdkNames = [
  "core-sdk",
  "plugin-sdk",
  "plugin-build",
  "plugin-testing",
  "plugin-query",
  "blocks",
].map((n) => `@plugmatica/${n}`);
export const uiNames = [
  "semantic-contracts",
  "i18n",
  "ui-kit",
  "data-viz",
  "graph",
].map((n) => `@plugmatica/${n}`);
export const names = [...uiNames, ...sdkNames];
export const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export function packageDir(name) {
  assert(names.includes(name), `Unknown package: ${name}`);
  return path.join(
    uiNames.includes(name)
      ? path.join(sdk, "node_modules/@plugmatica")
      : path.join(sdk, "frontend/packages"),
    name.split("/")[1],
  );
}
export function manifest(name) {
  const result = json(path.join(packageDir(name), "package.json"));
  assert.equal(result.name, name);
  assert.match(result.version, exact);
  return result;
}
export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^npm_config_/i.test(key) ||
      /^(?:NODE_AUTH_TOKEN|NPM_TOKEN|NODE_PATH|NODE_OPTIONS)$/i.test(key)
    )
      delete env[key];
  return {
    ...env,
    npm_config_registry: registry,
    npm_config_userconfig: fileURLToPath(
      new URL("./registry-user.npmrc", import.meta.url),
    ),
    npm_config_globalconfig: fileURLToPath(
      new URL("./registry-global.npmrc", import.meta.url),
    ),
    ...extra,
  };
}
export function npm(args, cwd, { capture = false, env = cleanEnv() } = {}) {
  return execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    maxBuffer: 32 * 1024 * 1024,
  });
}
export function physicalPackage(requireFrom, name) {
  for (const directory of requireFrom.resolve.paths(name) ?? []) {
    const p = path.join(directory, name, "package.json");
    if (!fs.existsSync(p)) continue;
    const m = json(p);
    assert.equal(m.name, name);
    return fs.realpathSync(path.dirname(p));
  }
  throw new Error(`Cannot resolve ${name}`);
}
