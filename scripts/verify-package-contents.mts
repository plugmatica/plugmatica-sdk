// Standard npm publisher dry-run only: no local package archive is produced.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sdkNames, manifest, packageDir, npm } from "./_internal/registry.mjs";
import {
  verifyInstalledPackageContents,
  verifyInstalledPublicEntrypoints,
} from "./package-content.mts";
const hostOnly = new Set([
  "runtime-shell",
  "@plugmatica/api-client",
  "@plugmatica/auth-client",
  "@plugmatica/plugin-devtools",
]);
for (const name of sdkNames) {
  const root = fs.realpathSync(packageDir(name)),
    source = manifest(name);
  const output = JSON.parse(
    npm(["pack", "--dry-run", "--json", "--ignore-scripts"], root, {
      capture: true,
    }),
  );
  assert.equal(output.length, 1);
  const inventory = output[0];
  assert.equal(inventory.name, name);
  assert.equal(inventory.version, source.version);
  assert(Array.isArray(inventory.files) && inventory.files.length > 0);
  assert.equal(
    inventory.files.length,
    new Set(inventory.files.map((file) => file.path)).size,
  );
  for (const required of ["package.json", "README.md", "LICENSE"])
    assert(
      inventory.files.some((file) => file.path === required),
      `${name}: missing ${required}`,
    );
  assert(
    inventory.files.some(
      (file) => file.path.startsWith("dist/") && /\.js$/.test(file.path),
    ),
    `${name}: no built JS`,
  );
  verifyInstalledPackageContents(root, source, inventory.files, hostOnly, true);
  verifyInstalledPublicEntrypoints(root, source, null);
  console.log(
    `${name}@${source.version}: publisher dry-run contents PASS (${inventory.files.length} files; no archive created)`,
  );
}
