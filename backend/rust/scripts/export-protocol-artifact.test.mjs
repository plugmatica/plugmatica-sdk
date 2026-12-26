import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  createProtocolArtifact,
  renderProtocol,
  sha256,
  validateMetadata,
  writeOrCheck,
  verifyGitInputs,
} from "./export-protocol-artifact.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const metadataText = fs.readFileSync(
  path.join(here, "../crates/plugin-manifest/protocol-metadata.json"),
  "utf8",
);
const metadata = JSON.parse(metadataText);
const provenance = {
  revision: "a".repeat(40),
  revisionEvidence: "archive-comment",
  archiveSha256: "b".repeat(64),
};
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "protocol-producer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("producer emits deterministic, byte-addressed metadata and projections", () => {
  const first = createProtocolArtifact(metadataText, provenance);
  assert.deepEqual(first, createProtocolArtifact(metadataText, provenance));
  const lock = JSON.parse(first.lockText);
  assert.equal(lock.sha256, sha256(first.artifactText));
  assert.equal(lock.metadataSha256, sha256(metadataText));
  assert.equal(first.artifact.metadataText, metadataText);
  for (const projection of Object.values(first.artifact.projections))
    assert.equal(projection.sha256, sha256(projection.content));
});

test("Core projection re-exports shared wire constants instead of defining a duplicate", () => {
  const projections = renderProtocol(metadata);
  for (const name of [
    "EXTENSION_KINDS",
    "EXTENSION_SURFACES",
    "OPERATION_EXTENSION_PHASES",
  ]) {
    assert.match(projections.semantic, new RegExp(`export const ${name} =`));
    assert.doesNotMatch(projections.core, new RegExp(`export const ${name} =`));
  }
  assert.match(projections.core, /from "@plugmatica\/semantic-contracts"/);
});

for (const [name, mutate, diagnostic] of [
  [
    "unknown metadata field",
    (value) => {
      value.unknown = true;
    },
    /Unknown/,
  ],
  [
    "missing metadata field",
    (value) => {
      delete value.extensionKinds;
    },
    /Missing/,
  ],
  [
    "unsupported version",
    (value) => {
      value.protocolVersion = "2.0";
    },
    /Unsupported/,
  ],
  [
    "empty values",
    (value) => {
      value.extensionKinds = [];
    },
    /nonempty/,
  ],
  [
    "duplicate values",
    (value) => {
      value.extensionKinds.push(value.extensionKinds[0]);
    },
    /unique/,
  ],
  [
    "non-string values",
    (value) => {
      value.extensionSurfaces = [1];
    },
    /strings/,
  ],
  [
    "negative limit",
    (value) => {
      value.entityQueryMaxLimit = -1;
    },
    /nonnegative/,
  ],
  [
    "fractional limit",
    (value) => {
      value.entityQueryMaxLimit = 1.5;
    },
    /integer/,
  ],
])
  test(`producer rejects ${name}`, () => {
    const value = structuredClone(metadata);
    mutate(value);
    assert.throws(() => validateMetadata(value), diagnostic);
  });

for (const [name, value] of [
  ["abbreviated revision", { ...provenance, revision: "abc" }],
  ["unknown provenance", { ...provenance, revisionEvidence: "unverified" }],
  ["archive without digest", { ...provenance, archiveSha256: null }],
  [
    "Git with archive evidence",
    { ...provenance, revisionEvidence: "git-commit" },
  ],
])
  test(`producer rejects ${name}`, () =>
    assert.throws(() => createProtocolArtifact(metadataText, value)));

test("producer check is read-only and rejects missing or stale output", (t) => {
  const destination = path.join(temporary(t), "nested/out.json");
  assert.throws(() => writeOrCheck(destination, "current", true), /stale/);
  assert.equal(fs.existsSync(path.dirname(destination)), false);
  writeOrCheck(destination, "old");
  assert.throws(() => writeOrCheck(destination, "current", true), /stale/);
  assert.equal(fs.readFileSync(destination, "utf8"), "old");
  writeOrCheck(destination, "current");
  writeOrCheck(destination, "current", true);
});

test("producer builds in an SDK-only tree with no frontend, npm install or Cargo", (t) => {
  const root = temporary(t);
  fs.mkdirSync(path.join(root, "crates/plugin-manifest"), { recursive: true });
  fs.mkdirSync(path.join(root, "scripts"));
  fs.copyFileSync(
    path.join(here, "export-protocol-artifact.mjs"),
    path.join(root, "scripts/export.mjs"),
  );
  fs.writeFileSync(
    path.join(root, "crates/plugin-manifest/protocol-metadata.json"),
    metadataText,
  );
  const args = [
    path.join(root, "scripts/export.mjs"),
    "--out",
    path.join(root, "artifacts"),
    "--source-revision",
    provenance.revision,
    "--revision-evidence",
    provenance.revisionEvidence,
    "--source-archive-sha256",
    provenance.archiveSha256,
  ];
  const run = (extra) =>
    spawnSync(process.execPath, [...args, ...extra], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: "", NODE_OPTIONS: "" },
    });
  const exported = run([]);
  assert.equal(exported.status, 0, exported.stderr);
  const checked = run(["--check"]);
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(fs.existsSync(path.join(root, "frontend")), false);
  assert.equal(
    fs.readFileSync(
      path.join(root, "artifacts/protocol-artifact.json"),
      "utf8",
    ),
    createProtocolArtifact(metadataText, provenance).artifactText,
  );
});

test("producer requires explicit destination and rejects unknown options", () => {
  for (const args of [[], ["--bogus"], ["--out"]]) {
    const result = spawnSync(
      process.execPath,
      [path.join(here, "export-protocol-artifact.mjs"), ...args],
      { encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
  }
});

function gitFixture(t) {
  const root = temporary(t);
  fs.mkdirSync(path.join(root, "crates/plugin-manifest"), { recursive: true });
  fs.mkdirSync(path.join(root, "scripts"));
  fs.writeFileSync(
    path.join(root, "crates/plugin-manifest/protocol-metadata.json"),
    metadataText,
  );
  fs.copyFileSync(
    path.join(here, "export-protocol-artifact.mjs"),
    path.join(root, "scripts/export-protocol-artifact.mjs"),
  );
  function git(...args) {
    const result = spawnSync("git", ["-C", root, ...args], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trim();
  }
  git("init", "--quiet");
  git("add", ".");
  git(
    "-c",
    "user.name=Protocol fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "protocol fixture",
  );
  return { root, revision: git("rev-parse", "HEAD") };
}
test("Git provenance verifies both canonical metadata and the producer bytes", (t) => {
  const { root, revision } = gitFixture(t);
  verifyGitInputs(root, revision);
});
test("Git provenance rejects changed metadata or producer even with a real revision", (t) => {
  const { root, revision } = gitFixture(t);
  const metadata = path.join(
    root,
    "crates/plugin-manifest/protocol-metadata.json",
  );
  fs.appendFileSync(metadata, " ");
  assert.throws(
    () => verifyGitInputs(root, revision),
    /differs from source revision/,
  );
  fs.writeFileSync(metadata, metadataText);
  fs.appendFileSync(
    path.join(root, "scripts/export-protocol-artifact.mjs"),
    "\n// changed\n",
  );
  assert.throws(
    () => verifyGitInputs(root, revision),
    /differs from source revision/,
  );
});
test("Git provenance cannot be invented from an arbitrary full hash", (t) => {
  const { root } = gitFixture(t);
  assert.throws(() => verifyGitInputs(root, "0".repeat(40)));
});
