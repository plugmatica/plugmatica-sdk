import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sdkNames, manifest } from "./_internal/registry.mjs";
import {
  archiveName,
  integrityOf,
  digestOf,
  readCandidate,
  publicationPlan,
  executePublicationPlan,
  waitForPublished,
} from "./release-candidate.mjs";

function fixture(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "sdk-candidate-test-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const releases = {};
  for (const name of sdkNames) {
    const version = manifest(name).version;
    const file = path.join(directory, archiveName(name, version));
    fs.writeFileSync(file, `test archive for ${name}`);
    releases[name] = { version, integrity: integrityOf(file) };
  }
  const commit = "a".repeat(40);
  const candidate = path.join(directory, "candidate.json");
  fs.writeFileSync(
    candidate,
    JSON.stringify({ schemaVersion: 1, commit, releases }),
  );
  return { directory, releases, commit, candidate };
}
const absent = () => new Response("", { status: 404 });
const state = (name, release, overrides = {}) =>
  new Response(
    JSON.stringify({
      name,
      versions: {
        [release.version]: {
          dist: {
            integrity: release.integrity,
            attestations: { provenance: { predicateType: "test" } },
          },
        },
      },
      "dist-tags": { beta: release.version },
      ...overrides,
    }),
    { status: 200 },
  );

test("candidate digest, source revision, package roster and archive bytes are bound", (t) => {
  const { directory, candidate, commit, releases } = fixture(t);
  const digest = digestOf(candidate);
  assert.deepEqual(readCandidate(directory, commit, digest).releases, releases);
  assert.throws(
    () => readCandidate(directory, "b".repeat(40), digest),
    /commit mismatch/,
  );
  assert.throws(
    () => readCandidate(directory, commit, "0".repeat(64)),
    /digest mismatch/,
  );
  fs.appendFileSync(
    path.join(
      directory,
      archiveName(sdkNames[0], releases[sdkNames[0]].version),
    ),
    "changed",
  );
  assert.throws(
    () => readCandidate(directory, commit, digest),
    /Archive integrity mismatch/,
  );
});

test("first publication checks all names before returning a dependency-ordered plan", async (t) => {
  const { releases } = fixture(t);
  const queried = [];
  const plan = await publicationPlan(releases, false, async (url) => {
    queried.push(decodeURIComponent(new URL(url).pathname.slice(1)));
    return absent();
  });
  assert.deepEqual(queried, sdkNames);
  const writes = [];
  executePublicationPlan(plan, releases, (name) => writes.push(name));
  assert.deepEqual(writes, sdkNames);
});

test("collision stops first publication; only byte-identical beta version is resumable", async (t) => {
  const { releases } = fixture(t);
  const name = sdkNames[0];
  const fetcher = async (url) =>
    decodeURIComponent(new URL(url).pathname.slice(1)) === name
      ? state(name, releases[name])
      : absent();
  await assert.rejects(publicationPlan(releases, false, fetcher), /collision/);
  const plan = await publicationPlan(releases, true, fetcher);
  assert.deepEqual(plan[0], [name, "already-published"]);
  const writes = [];
  executePublicationPlan(plan, releases, (n) => writes.push(n));
  assert.deepEqual(writes, sdkNames.slice(1));
  await assert.rejects(
    publicationPlan(releases, true, async () =>
      state(name, { ...releases[name], integrity: "different" }),
    ),
    /collision/,
  );
});

test("registry transport failure and unrelated package names fail closed", async (t) => {
  const { releases } = fixture(t);
  await assert.rejects(
    publicationPlan(
      releases,
      false,
      async () => new Response("", { status: 503 }),
    ),
    /503/,
  );
  await assert.rejects(
    publicationPlan(releases, false, async () =>
      state(sdkNames[0], releases[sdkNames[0]], {
        versions: {
          "9.9.9": { repository: { url: "https://example.invalid" } },
        },
        "dist-tags": { latest: "9.9.9" },
      }),
    ),
    /reviewed before publication/,
  );
});

test("registry acceptance retries pending reads but never confirmed integrity conflicts", async (t) => {
  const { releases } = fixture(t);
  const attempts = new Map();
  let now = 0;
  await waitForPublished(releases, {
    now: () => now,
    wait: async (delay) => {
      now += delay;
    },
    timeoutMs: 60_000,
    fetcher: async (url) => {
      const name = decodeURIComponent(new URL(url).pathname.slice(1));
      const count = (attempts.get(name) ?? 0) + 1;
      attempts.set(name, count);
      return count === 1 ? absent() : state(name, releases[name]);
    },
  });
  assert.deepEqual(
    [...attempts.values()],
    sdkNames.map(() => 2),
  );
  await assert.rejects(
    waitForPublished(releases, {
      fetcher: async (url) => {
        const name = decodeURIComponent(new URL(url).pathname.slice(1));
        return state(name, { ...releases[name], integrity: "wrong" });
      },
    }),
    /integrity mismatch/,
  );
});
