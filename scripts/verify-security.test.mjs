import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateLicences } from "./verify-security.mjs";
const policy = { schemaVersion: 1, allowedLicences: ["MIT"] };
test("production licence policy fails closed on unknown, empty and malformed inventories", () => {
  validateLicences({ MIT: [{ name: "example" }] }, policy);
  validateLicences({}, policy, { emptyAllowed: true });
  for (const inventory of [
    {},
    { UNKNOWN: [{ name: "example" }] },
    { MIT: [] },
    { MIT: [{}] },
    null,
    [],
  ])
    assert.throws(() => validateLicences(inventory, policy));
});

test("real licence policy permits only named Lightning CSS packages under MPL-2.0", () => {
  const actual = JSON.parse(
    fs.readFileSync(
      new URL("../release/dependency-licence-policy.json", import.meta.url),
      "utf8",
    ),
  );
  const packages = actual.packageExceptions["MPL-2.0"];
  assert(!actual.allowedLicences.includes("MPL-2.0"));
  for (const name of [
    "lightningcss",
    "lightningcss-linux-x64-gnu",
    "lightningcss-darwin-arm64",
    "lightningcss-win32-x64-msvc",
  ])
    assert(packages.includes(name));
  validateLicences(
    {
      "MPL-2.0": packages.map((name) => ({ name })),
      MIT: [{ name: "example" }],
    },
    actual,
  );
  assert.throws(
    () =>
      validateLicences(
        { "MPL-2.0": [{ name: "lightningcss" }, { name: "unreviewed" }] },
        actual,
      ),
    /Unapproved licence: MPL-2.0 \(unreviewed\)/,
  );
  for (const name of [
    "lightningcss-unreviewed",
    "lightningcss-linux-x64-gnu-other",
    "@other/lightningcss",
  ])
    assert.throws(
      () => validateLicences({ "MPL-2.0": [{ name }] }, actual),
      /Unapproved licence/,
    );
  for (const licence of ["GPL-3.0-only", "UNKNOWN", "MPL-1.1"])
    assert.throws(
      () => validateLicences({ [licence]: [{ name: "lightningcss" }] }, actual),
      /Unapproved licence/,
    );
  assert.throws(
    () => validateLicences({ "MPL-2.0": [null] }, actual),
    /Invalid package/,
  );
  assert.throws(
    () =>
      validateLicences(
        { MIT: [{ name: "example" }] },
        { ...actual, packageExceptions: { "MPL-2.0": "lightningcss" } },
      ),
    /Invalid licence exception/,
  );
});

test("mixed licence distribution is permitted only for Plugin Build", () => {
  const actual = JSON.parse(
    fs.readFileSync(
      new URL("../release/dependency-licence-policy.json", import.meta.url),
      "utf8",
    ),
  );
  for (const licence of ["MIT AND Apache-2.0", "(MIT AND Apache-2.0)"]) {
    validateLicences(
      { [licence]: [{ name: "@plugmatica/plugin-build" }] },
      actual,
    );
    assert.throws(
      () => validateLicences({ [licence]: [{ name: "unreviewed" }] }, actual),
      /Unapproved licence/,
    );
  }
});

// Exercise the real CLI with a deterministic pnpm stub. All fixture files are
// removed even when the tested command fails; no real registry access occurs.
test(
  "security CLI is console-only and fails closed on scanner and licence errors",
  { skip: process.platform === "win32" },
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sdk-security-test-"));
    try {
      const bin = path.join(root, "pnpm");
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node
const args=process.argv.slice(2),mode=process.env.SDK_TEST_SECURITY_MODE;
if(args[0]==='audit'){
 if(JSON.stringify(args)!==JSON.stringify(['audit','--prod','--audit-level','low','--json']))process.exit(9);
 if(mode==='audit-failure'){console.log(JSON.stringify({advisories:{example:'test advisory'}}));console.error('audit failed');process.exit(1);}
 if(mode==='malformed'){console.log('not json');process.exit(0);}
 if(mode==='audit-error'){console.log(JSON.stringify({error:{message:'registry error'}}));process.exit(0);}
 console.log(JSON.stringify({advisories:{},metadata:{vulnerabilities:{total:0}}}));
}else if(JSON.stringify(args)===JSON.stringify(['licenses','list','--prod','--json'])){
 if(mode==='license-failure'){console.error('license scanner failed');process.exit(2);}
 console.log(JSON.stringify({'MPL-2.0':[{name:'lightningcss'},{name:mode==='unapproved'?'unreviewed':'lightningcss-linux-x64-gnu'}]}));
}else process.exit(9);
`,
        { mode: 0o755 },
      );
      const script = fileURLToPath(
        new URL("./verify-security.mjs", import.meta.url),
      );
      const before = fs.readdirSync(root).sort();
      for (const [mode, expected] of [
        ["ok", /policy gates PASS/],
        ["audit-failure", /test advisory/],
        ["malformed", /invalid JSON response/],
        ["audit-error", /Invalid production audit report/],
        ["license-failure", /license scanner failed/],
        ["unapproved", /Unapproved licence: MPL-2.0 \(unreviewed\)/],
      ]) {
        const result = spawnSync(process.execPath, [script], {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: root + path.delimiter + process.env.PATH,
            TMPDIR: root,
            TMP: root,
            TEMP: root,
            RELEASE_SECURITY_DIR: path.join(root, "exported-security"),
            SDK_TEST_SECURITY_MODE: mode,
          },
        });
        assert.equal(result.error, undefined);
        assert.equal(
          result.status,
          mode === "ok" ? 0 : 1,
          result.stdout + result.stderr,
        );
        assert.match(result.stdout + result.stderr, expected);
        assert.deepEqual(
          fs.readdirSync(root).sort(),
          before,
          `Unexpected retained output: ${mode}`,
        );
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
