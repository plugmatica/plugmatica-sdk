import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { createCurrentExtensionContract } from "@plugmatica/core-sdk";
import {
  contractFromManifestPayload,
  writeContractBaselineFile,
} from "./contract";
import {
  ExplicitContractBaselineProvider,
  GitTagContractBaselineProvider,
  InstalledPluginContractBaselineProvider,
  RegistryContractBaselineProvider,
  RepositoryContractBaselineProvider,
  resolveContractBaseline,
} from "./providers";

const pluginId = "example.compatibility";
const contract = createCurrentExtensionContract({
  surfaces: [],
  events: [],
  providers: [],
});
const record = {
  pluginId,
  pluginVersion: "1.4.2",
  publishedAt: "published",
  installedAt: "installed",
  contract,
};
const context = (
  root: string,
  mode: "development" | "publish" = "development",
) => ({ pluginId, projectRoot: root, mode }) as const;
async function fixture(run: (root: string) => Promise<void>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugmatica-baseline-"));
  try {
    await run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("manifest metadata keeps branch-specific identity and nested timestamp precedence", () => {
  assert.deepEqual(
    contractFromManifestPayload({
      manifest: { key: pluginId, version: "2.0", contract },
      publishedAt: "outer",
    }),
    { pluginId, pluginVersion: "2.0", publishedAt: "outer", contract },
  );
  assert.deepEqual(
    contractFromManifestPayload({ ...record, key: "other", version: "0" }),
    record,
  );
  assert.deepEqual(contractFromManifestPayload(contract), { contract });
});

test("explicit/installed baseline owners retain timestamp scope and mismatch behavior", async () =>
  fixture(async (root) => {
    const file = path.join(root, "manifest.json"),
      wrong = path.join(root, "wrong.json");
    fs.writeFileSync(file, JSON.stringify(record));
    fs.writeFileSync(
      wrong,
      JSON.stringify({ ...record, pluginId: "another.plugin" }),
    );
    const explicit = await new ExplicitContractBaselineProvider(file).resolve(
      context(root),
    );
    assert.equal(explicit?.publishedAt, "published");
    assert.equal(explicit?.provenance.installedAt, "installed");
    await assert.rejects(
      new ExplicitContractBaselineProvider(wrong).resolve(context(root)),
      /pluginId 'another.plugin' does not match/,
    );
    const installed = await new InstalledPluginContractBaselineProvider([
      wrong,
      file,
    ]).resolve(context(root));
    assert.equal(installed?.pluginVersion, "1.4.2");
    assert.equal(installed?.publishedAt, undefined);
    assert.equal(installed?.provenance.publishedAt, undefined);
    assert.equal(installed?.provenance.installedAt, "installed");
  }));

test("repository/Git baseline owners preserve version, diagnostics and provenance", async () =>
  fixture(async (root) => {
    const file = path.join(root, "plugmatica.contract.json");
    writeContractBaselineFile(file, {
      formatVersion: 1,
      pluginId,
      pluginVersion: "1.4.2",
      contract,
      diagnostics: [{ kind: "surface", key: "detail" }],
    });
    const repository = await new RepositoryContractBaselineProvider().resolve(
      context(root),
    );
    assert.deepEqual(repository?.diagnostics, [
      { kind: "surface", key: "detail" },
    ]);
    assert.equal(repository?.publishedAt, undefined);
    const git = (...args: string[]) => {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr ?? String(result.error));
    };
    git("init", "--quiet");
    git("add", "plugmatica.contract.json");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "baseline",
    );
    git("tag", "v1");
    const tagged = await new GitTagContractBaselineProvider({
      tag: "v1",
    }).resolve(context(root));
    assert.deepEqual(tagged?.contract, repository?.contract);
    assert.equal(
      tagged?.provenance.reference,
      "git:v1:plugmatica.contract.json",
    );
    assert.equal(tagged?.provenance.pluginVersion, "1.4.2");
    assert.equal(tagged?.publishedAt, undefined);
    assert.equal(tagged?.installedAt, undefined);
  }));

test("Git baselines resolve directory aliases and historical-only paths without allowing repository escapes", async () =>
  fixture(async (root) => {
    const repositoryRoot = path.join(root, "repo");
    const projectRoot = path.join(repositoryRoot, "plugin");
    const historyPath = path.join(projectRoot, "old", "baseline.json");
    writeContractBaselineFile(historyPath, {
      formatVersion: 1,
      pluginId,
      pluginVersion: "1.4.2",
      contract,
    });
    const git = (...args: string[]) => {
      const result = spawnSync("git", args, {
        cwd: repositoryRoot,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr ?? String(result.error));
    };
    git("init", "--quiet");
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "baseline",
    );
    git("tag", "v1");
    // Junctions work without symlink privileges on Windows; on POSIX this is a directory symlink.
    const alias = path.join(root, "alias");
    fs.symlinkSync(repositoryRoot, alias, "junction");
    const aliasedProject = path.join(alias, "plugin");
    fs.rmSync(path.dirname(historyPath), { recursive: true });
    const canonicalProject = fs.realpathSync.native(projectRoot);
    const canonicalRepository = fs.realpathSync.native(repositoryRoot);
    const cases = [
      [aliasedProject, "old/baseline.json"],
      [canonicalProject, path.join(aliasedProject, "old", "baseline.json")],
      [aliasedProject, path.join(canonicalProject, "old", "baseline.json")],
    ];
    for (const [project, baselinePath] of cases) {
      const baseline = await new GitTagContractBaselineProvider({
        tag: "v1",
        baselinePath,
      }).resolve(context(project));
      assert.deepEqual(baseline?.contract, contract);
      assert.equal(
        baseline?.provenance.reference,
        "git:v1:plugin/old/baseline.json",
      );
    }
    for (const baselinePath of [
      "../../outside.json",
      "..",
      path.dirname(canonicalRepository),
      canonicalRepository,
      path.join(root, "repo-other", "missing", "baseline.json"),
    ]) {
      await assert.rejects(
        new GitTagContractBaselineProvider({ tag: "v1", baselinePath }).resolve(
          context(aliasedProject),
        ),
        /outside repository/,
      );
    }
    assert.equal(
      await new GitTagContractBaselineProvider({
        tag: "missing",
        baselinePath: "old/baseline.json",
      }).resolve(context(aliasedProject)),
      null,
    );
    assert.equal(
      await new GitTagContractBaselineProvider({
        tag: "v1",
        baselinePath: "old/missing.json",
      }).resolve(context(aliasedProject)),
      null,
    );
  }));

test("registry keeps publication and cache metadata without exposing installed time or bypassing publish authority", async () =>
  fixture(async (root) => {
    let calls = 0;
    const registry = new RegistryContractBaselineProvider({
      endpoint: "https://registry.example/{pluginId}",
      cacheDir: path.join(root, "cache"),
      registryName: "test-registry",
      fetch: async () => {
        calls++;
        return new Response(JSON.stringify(record), { status: 200 });
      },
    });
    const first = await registry.resolve(context(root));
    assert.equal(first?.provenance.publishedAt, "published");
    assert.equal(first?.installedAt, undefined);
    assert.equal(first?.provenance.installedAt, undefined);
    assert.equal(
      (await registry.resolve(context(root)))?.provenance.cache,
      "fresh",
    );
    assert.equal(
      (await registry.resolve({ ...context(root), offline: true }))?.provenance
        .cache,
      "offline",
    );
    assert.equal(calls, 1);
    await assert.rejects(
      resolveContractBaseline({
        context: { ...context(root, "publish"), offline: true },
        providers: [registry, new RepositoryContractBaselineProvider()],
      }),
      /authoritative/,
    );
  }));
