// Release-only package artifacts. Never publish or rebuild during preparation.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  sdk as root,
  sdkNames as PACKAGES,
  manifest,
  packageDir,
  cleanEnv,
} from "./_internal/registry.mjs";

function validateReleaseInputs(releases) {
  assert.deepEqual(
    Object.keys(releases).sort(),
    [...PACKAGES].sort(),
    "Unexpected SDK package roster",
  );
  for (const name of PACKAGES) {
    const { version, integrity } = releases[name];
    assert.equal(
      version,
      manifest(name).version,
      `Source version mismatch: ${name}`,
    );
    assert(
      /^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity),
      `Invalid integrity: ${name}`,
    );
  }
}

const registry = "https://registry.npmjs.org/";
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
export const archiveName = (name, version) =>
  `${name.replace("@", "").replace("/", "-")}-${version}.tgz`;
export const integrityOf = (file) =>
  `sha512-${createHash("sha512").update(fs.readFileSync(file)).digest("base64")}`;
export const digestOf = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sourceManifest = manifest;
const gitHead = () =>
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();

export function readCandidate(directory, expectedCommit, expectedDigest) {
  const file = path.join(directory, "candidate.json");
  assert(
    fs.lstatSync(file).isFile(),
    "Candidate manifest must be a regular file",
  );
  if (expectedDigest !== undefined)
    assert.equal(
      digestOf(file),
      expectedDigest,
      "Candidate manifest digest mismatch",
    );
  const candidate = readJson(file);
  assert.equal(candidate.schemaVersion, 1);
  assert(/^[a-f0-9]{40}$/.test(candidate.commit), "Invalid source commit");
  if (expectedCommit !== undefined)
    assert.equal(candidate.commit, expectedCommit, "Candidate commit mismatch");
  validateReleaseInputs(candidate.releases);
  for (const name of PACKAGES) {
    const release = candidate.releases[name];
    assert.equal(
      release.version,
      sourceManifest(name).version,
      `Source version mismatch: ${name}`,
    );
    const archive = path.join(directory, archiveName(name, release.version));
    assert(
      fs.lstatSync(archive).isFile(),
      `Missing or linked archive: ${name}`,
    );
    assert.equal(
      integrityOf(archive),
      release.integrity,
      `Archive integrity mismatch: ${name}`,
    );
  }
  return candidate;
}

export async function packCandidate(directory, commit = gitHead()) {
  const { verifyInstalledPackageContents, verifyInstalledPublicEntrypoints } =
    await import("./package-content.mts");
  const hostOnly = new Set([
    "runtime-shell",
    "@plugmatica/api-client",
    "@plugmatica/auth-client",
    "@plugmatica/plugin-devtools",
  ]);
  assert(/^[a-f0-9]{40}$/.test(commit), "Expected a Git commit");
  fs.mkdirSync(directory, { recursive: true });
  directory = fs.realpathSync(directory);
  const source = fs.realpathSync(root);
  assert(
    directory !== source && !directory.startsWith(source + path.sep),
    "Pack outside the source repository",
  );
  assert.equal(
    fs.readdirSync(directory).length,
    0,
    "Candidate directory must be empty",
  );
  const releases = {};
  for (const name of PACKAGES) {
    const packageRoot = fs.realpathSync(packageDir(name));
    const manifest = sourceManifest(name);
    assert(
      !manifest.private &&
        manifest.publishConfig?.registry === registry &&
        manifest.publishConfig?.access === "public" &&
        manifest.publishConfig?.tag === "beta" &&
        manifest.publishConfig?.provenance === true,
      `Invalid publish configuration: ${name}`,
    );
    for (const group of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
    ])
      for (const dependency of Object.keys(manifest[group] ?? {}))
        if (PACKAGES.includes(dependency))
          assert(
            Object.hasOwn(releases, dependency),
            `Invalid publication order: ${name} -> ${dependency}`,
          );
    const result = JSON.parse(
      execFileSync(
        "npm",
        ["pack", "--ignore-scripts", "--json", "--pack-destination", directory],
        {
          cwd: packageRoot,
          encoding: "utf8",
          env: cleanEnv(),
          maxBuffer: 16 * 1024 * 1024,
        },
      ),
    );
    assert.equal(result.length, 1);
    const inventory = result[0];
    assert.equal(inventory.name, name);
    assert.equal(inventory.version, manifest.version);
    assert.equal(
      inventory.files.length,
      new Set(inventory.files.map((file) => file.path)).size,
    );
    for (const required of ["package.json", "README.md", "LICENSE"])
      assert(
        inventory.files.some((file) => file.path === required),
        `${name}: missing ${required}`,
      );
    verifyInstalledPackageContents(
      packageRoot,
      manifest,
      inventory.files,
      hostOnly,
      true,
    );
    verifyInstalledPublicEntrypoints(packageRoot, manifest, null);
    const filename = archiveName(manifest.name, manifest.version);
    assert.equal(inventory.filename, filename);
    const integrity = integrityOf(path.join(directory, filename));
    assert.equal(
      inventory.integrity,
      integrity,
      `npm pack integrity mismatch: ${manifest.name}`,
    );
    releases[manifest.name] = { version: manifest.version, integrity };
    console.log(`Packed ${manifest.name}@${manifest.version}: ${integrity}`);
  }
  writeJson(path.join(directory, "candidate.json"), {
    schemaVersion: 1,
    commit,
    releases,
  });
  readCandidate(directory, commit);
  return directory;
}

// Pending metadata and transient reads are only retried by final acceptance.
// Publication preflight remains fail-closed: only an explicit 404 means absence.
class RegistryPending extends Error {}
function transientRead(error) {
  return (
    error instanceof TypeError ||
    ["AbortError", "TimeoutError"].includes(error?.name)
  );
}
export async function registryState(name, fetcher = fetch, timeoutMs = 30_000) {
  let response;
  try {
    response = await fetcher(`${registry}${encodeURIComponent(name)}`, {
      headers: { accept: "application/json", "cache-control": "no-cache" },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch (error) {
    if (transientRead(error))
      throw new RegistryPending(
        `Registry read temporarily unavailable: ${name}`,
        { cause: error },
      );
    throw error;
  }
  if (response.status === 404) return null;
  if ([408, 429, 500, 502, 503, 504].includes(response.status))
    throw new RegistryPending(
      `Registry returned ${response.status} for ${name}`,
    );
  assert(response.ok, `Registry returned ${response.status} for ${name}`);
  let value;
  try {
    value = await response.json();
  } catch (error) {
    if (transientRead(error))
      throw new RegistryPending(
        `Registry response temporarily unavailable: ${name}`,
        { cause: error },
      );
    throw error;
  }
  assert.equal(value.name, name, `Registry name mismatch: ${name}`);
  assert(
    value.versions &&
      typeof value.versions === "object" &&
      !Array.isArray(value.versions) &&
      value["dist-tags"] &&
      typeof value["dist-tags"] === "object" &&
      !Array.isArray(value["dist-tags"]),
    `Invalid registry metadata: ${name}`,
  );
  return value;
}
export function publicationDisposition(state, name, release, resume) {
  const existing = state?.versions[release.version];
  if (state && !existing) {
    const latest = state.versions[state["dist-tags"].latest];
    assert(
      latest?.repository?.url === sourceManifest(name).repository.url,
      `Existing registry package must be reviewed before publication: ${name}`,
    );
  }
  if (!existing) return "publish";
  assert(
    resume &&
      existing.dist?.integrity === release.integrity &&
      state["dist-tags"].beta === release.version,
    `Version collision or unsafe resume: ${name}@${release.version}`,
  );
  return "already-published";
}
export async function publicationPlan(releases, resume, fetcher = fetch) {
  validateReleaseInputs(releases);
  const plan = [];
  for (const name of PACKAGES)
    plan.push([
      name,
      publicationDisposition(
        await registryState(name, fetcher),
        name,
        releases[name],
        resume,
      ),
    ]);
  return plan;
}
export async function assertPublished(
  name,
  release,
  fetcher = fetch,
  timeoutMs = 30_000,
) {
  const state = await registryState(name, fetcher, timeoutMs);
  const version = state?.versions[release.version];
  const label = `${name}@${release.version}`;
  if (!version)
    throw new RegistryPending(`Published version not visible yet: ${label}`);
  const dist = version.dist;
  if (dist?.integrity === undefined)
    throw new RegistryPending(`Published integrity not visible yet: ${label}`);
  assert.equal(
    dist.integrity,
    release.integrity,
    `Published integrity mismatch: ${label}`,
  );
  // The beta tag can still reflect an earlier version while metadata propagates.
  if (state["dist-tags"].beta !== release.version)
    throw new RegistryPending(`Published beta tag not visible yet: ${label}`);
  // npm audit signatures verifies the attestation cryptographically in the
  // independent post-publication consumer; absence must not count as a pass.
  if (!(
    typeof dist.attestations?.provenance?.predicateType === "string" &&
    dist.attestations.provenance.predicateType.length > 0
  ))
    throw new RegistryPending(`Published provenance missing: ${label}`);
}

// One bounded waiting window for the whole release, only in registry acceptance.
// Retry reads of pending packages, never publication writes or confirmed conflicts.
export async function waitForPublished(
  releases,
  {
    fetcher = fetch,
    now = () => performance.now(),
    wait = sleep,
    timeoutMs = 300_000,
  } = {},
) {
  validateReleaseInputs(releases);
  assert(
    Number.isSafeInteger(timeoutMs) && timeoutMs > 0,
    "Invalid registry waiting deadline",
  );
  const deadline = now() + timeoutMs;
  const pending = new Map(PACKAGES.map((name) => [name, "not checked"]));
  const timedOut = () =>
    new Error(
      `Registry acceptance timed out; publication is not retried. Pending: ${[...pending].map(([name, reason]) => `${name}: ${reason}`).join("; ")}`,
    );
  while (pending.size) {
    for (const name of pending.keys()) {
      const remaining = Math.floor(deadline - now());
      if (remaining <= 0) throw timedOut();
      try {
        await assertPublished(
          name,
          releases[name],
          fetcher,
          Math.min(30_000, remaining),
        );
      } catch (error) {
        if (!(error instanceof RegistryPending)) throw error;
        pending.set(name, error.message);
        continue;
      }
      if (now() >= deadline) throw timedOut();
      pending.delete(name);
      console.log(
        `Verified published metadata: ${name}@${releases[name].version}`,
      );
    }
    if (!pending.size) return;
    const delay = Math.min(10_000, Math.floor(deadline - now()));
    if (delay <= 0) throw timedOut();
    console.log(
      `Waiting for registry acceptance (${pending.size} pending): ${[...pending.values()].join("; ")}`,
    );
    await wait(delay);
  }
}

// The entire preflight must finish before this write-only phase starts.
// A successful npm publish is sufficient to proceed to the next package.
export function executePublicationPlan(plan, releases, publish) {
  for (const [name, action] of plan) {
    const release = releases[name];
    if (action === "publish") publish(name, release);
    else {
      assert.equal(
        action,
        "already-published",
        "Unknown publication disposition",
      );
      console.log(
        `Already published identical artifact: ${name}@${release.version}`,
      );
    }
  }
}

async function publishCandidate(directory) {
  assert.equal(
    process.env.GITHUB_ACTIONS,
    "true",
    "Publication is GitHub Actions only",
  );
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.GITHUB_REPOSITORY, "plugmatica/plugmatica-sdk");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(
    process.env.NPM_PUBLICATION_ENABLED,
    "true",
    "Protected environment must explicitly enable publishing",
  );
  assert.equal(gitHead(), process.env.GITHUB_SHA);
  assert(
    /^[a-f0-9]{64}$/.test(process.env.CANDIDATE_DIGEST ?? ""),
    "Missing approved candidate digest",
  );
  const { releases } = readCandidate(
    directory,
    process.env.GITHUB_SHA,
    process.env.CANDIDATE_DIGEST,
  );
  const auth = process.env.RELEASE_AUTH;
  assert(
    ["oidc", "bootstrap"].includes(auth),
    "Unknown publication authentication mode",
  );
  if (auth === "bootstrap")
    assert(process.env.NODE_AUTH_TOKEN, "Missing approved bootstrap token");
  else
    assert(
      !process.env.NODE_AUTH_TOKEN && !process.env.NPM_TOKEN,
      "OIDC mode must not have an npm token",
    );
  const npmVersion = execFileSync("npm", ["--version"], {
    encoding: "utf8",
  }).trim();
  const [major, minor, patch] = npmVersion.split(".").map(Number);
  assert(
    major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1))),
    "Trusted publication requires npm >= 11.5.1",
  );
  // All collisions are checked before the first write. Failed-job reruns may
  // resume only byte-identical packages already tagged beta, from this run.
  const resume = Number(process.env.GITHUB_RUN_ATTEMPT) > 1;
  const plan = await publicationPlan(releases, resume);
  const config = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-publish-config-"),
  );
  const env = cleanEnv(
    auth === "bootstrap"
      ? { NODE_AUTH_TOKEN: process.env.NODE_AUTH_TOKEN }
      : {},
  );
  // In OIDC mode use a genuinely token-free config. The token placeholder is
  // written only for explicit first-publication bootstrap; no token value is
  // written to disk. Never inherit ambient npm configuration or overrides.
  for (const key of Object.keys(env))
    if (/^npm_config_/i.test(key)) delete env[key];
  env.npm_config_userconfig = path.join(config, "user.npmrc");
  env.npm_config_globalconfig = path.join(config, "global.npmrc");
  fs.writeFileSync(
    env.npm_config_userconfig,
    `registry=${registry}\n${auth === "bootstrap" ? "//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n" : ""}`,
    { mode: 0o600 },
  );
  fs.writeFileSync(env.npm_config_globalconfig, "", { mode: 0o600 });
  try {
    executePublicationPlan(plan, releases, (name, release) => {
      execFileSync(
        "npm",
        [
          "publish",
          path.join(directory, archiveName(name, release.version)),
          "--ignore-scripts",
          "--access=public",
          "--tag=beta",
          "--provenance",
          `--registry=${registry}`,
        ],
        { cwd: directory, env, stdio: "inherit" },
      );
    });
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [mode, ...args] = process.argv.slice(2);
  assert(
    ["pack", "publish"].includes(mode) && args.length <= 1,
    "Usage: release-candidate.mjs pack [outside-directory] | publish directory",
  );
  if (mode === "pack") {
    assert.equal(args.length, 1, "Candidate directory required");
    const directory = path.resolve(args[0]);
    console.log(`Candidate: ${await packCandidate(directory)}`);
  } else {
    assert.equal(args.length, 1, "Candidate directory required");
    await publishCandidate(path.resolve(args[0]));
  }
}
