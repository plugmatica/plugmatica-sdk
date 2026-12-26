import { test as vitestTest } from "vitest";
import { compareBackendWorkflowCompatibility } from "../backend-workflow-compatibility";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_VERSION,
  createCurrentExtensionContract,
  standardSurfaceDefinition,
  type CurrentExtensionContract,
} from "@plugmatica/core-sdk";

import {
  ExplicitContractBaselineProvider,
  InstalledPluginContractBaselineProvider,
  RegistryContractBaselineProvider,
  RepositoryContractBaselineProvider,
  buildCurrentContractSnapshot,
  checkContractCompatibility,
  compareExtensionContracts,
  createRepositoryBaselineFile,
  enforceStrictCompatibility,
  formatCompatibilityReport,
  initRepositoryContractBaseline,
  resolveContractBaseline,
  updateRepositoryContractBaseline,
  writeContractBaselineFile,
  type ContractBaseline,
  type ContractBaselineContext,
} from ".";

vitestTest("Contract compatibility and baseline resolution", main);

async function main(): Promise<void> {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-contracts-"),
  );
  try {
    await runTests(tempRoot);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function runTests(root: string): Promise<void> {
  const project = createProject(
    path.join(root, "project"),
    source("email", "save", "Save"),
  );
  const first = buildCurrentContractSnapshot(project);
  const rebuilt = buildCurrentContractSnapshot(project);
  assert.deepEqual(
    rebuilt.contract,
    first.contract,
    "no-op rebuild must be deterministic",
  );

  // Formatting, labels and translations are diagnostic/presentation state, not ABI.
  const formattedProject = createProject(
    path.join(root, "formatted"),
    `
      import { Form, Button } from "@plugmatica/ui-kit";
      const actions = { save: async () => undefined };
      export function CustomerDetail() {
        return (
          <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
            <Form.Input
              name="email"
              label="Translated email label"
            />
            <Button action={actions.save} aria-label="Different label">Persist customer</Button>
          </Form>
        );
      }
    `,
  );
  assert.deepEqual(
    buildCurrentContractSnapshot(formattedProject).contract,
    first.contract,
    "formatting/label edits must not change the Current Extension Contract",
  );
  const movedSourcePath = path.join(
    formattedProject.sourceDir,
    "MovedCustomerDetail.tsx",
  );
  fs.renameSync(formattedProject.sourcePath, movedSourcePath);
  assert.deepEqual(
    buildCurrentContractSnapshot(formattedProject).contract,
    first.contract,
    "moving a source file without changing semantic scope must not change public identity",
  );
  formattedProject.sourcePath = movedSourcePath;

  // Fresh clone + repository baseline is immediately usable and repository files are deterministic.
  const repoFile = path.join(project.manifestPath, "..");
  const initialized = initRepositoryContractBaseline(project);
  assert.equal(fs.existsSync(initialized.path), true);
  assert.throws(
    () => initRepositoryContractBaseline(project),
    /already exists/,
  );
  const baselineJson = fs.readFileSync(initialized.path, "utf8");
  assert.equal(baselineJson.includes('"line"'), false);
  assert.equal(baselineJson.includes('"column"'), false);
  assert.equal(baselineJson.includes('"range"'), false);

  const repoCheck = await checkContractCompatibility({
    ...project,
    providers: [new RepositoryContractBaselineProvider()],
  });
  assert.equal(repoCheck.report.status, "compatible");
  assert.equal(repoCheck.report.baseline?.kind, "repository");
  assert.ok(
    formatCompatibilityReport(repoCheck.report).includes(
      "Repository Contract Baseline",
    ),
  );

  // No baseline is a valid state and strict mode does not invent/fail history.
  const noBaseline = await checkContractCompatibility({
    ...formattedProject,
    providers: [],
  });
  assert.equal(noBaseline.report.status, "no-baseline");
  assert.equal(noBaseline.report.baseline, null);
  enforceStrictCompatibility(noBaseline.report);

  // Explicit baseline has highest development precedence.
  const explicitFile = path.join(root, "explicit.contract.json");
  const explicitBaseline = createRepositoryBaselineFile(first);
  writeContractBaselineFile(explicitFile, explicitBaseline);
  const precedence = await resolveContractBaseline({
    context: context(first.pluginId, project.manifestPath, "development"),
    providers: [
      new InstalledPluginContractBaselineProvider(
        path.join(root, "missing-installed.json"),
      ),
      new RepositoryContractBaselineProvider(initialized.path),
      new ExplicitContractBaselineProvider(explicitFile),
    ],
  });
  assert.equal(precedence.baseline?.provenance.kind, "explicit");
  assert.equal(precedence.attempts[0]?.kind, "explicit");
  assert.ok(
    precedence.attempts.some(
      (attempt) =>
        attempt.kind === "repository" && attempt.status === "skipped",
    ),
  );

  const explicitManifestFile = path.join(root, "explicit-manifest.json");
  fs.writeFileSync(
    explicitManifestFile,
    JSON.stringify(
      manifestWithContract(first.pluginId, "0.7.0", first.contract),
    ),
  );
  const explicitManifest = await new ExplicitContractBaselineProvider(
    explicitManifestFile,
  ).resolve(context(first.pluginId, project.manifestPath, "development"));
  assert.equal(
    explicitManifest?.pluginVersion,
    "0.7.0",
    "explicit provider must accept an exact manifest file",
  );

  const explicitRawContractFile = path.join(
    root,
    "explicit-current-contract.json",
  );
  fs.writeFileSync(explicitRawContractFile, JSON.stringify(first.contract));
  const explicitRawContract = await new ExplicitContractBaselineProvider(
    explicitRawContractFile,
  ).resolve(context(first.pluginId, project.manifestPath, "development"));
  assert.deepEqual(
    explicitRawContract?.contract,
    first.contract,
    "explicit provider must accept a raw Current Extension Contract",
  );

  // Installed plugin manifests are valid OSS/private baselines.
  const installedManifest = path.join(root, "installed", "manifest.json");
  fs.mkdirSync(path.dirname(installedManifest), { recursive: true });
  fs.writeFileSync(
    installedManifest,
    `${JSON.stringify(manifestWithContract(first.pluginId, "0.9.0", first.contract), null, 2)}\n`,
  );
  const installed = await new InstalledPluginContractBaselineProvider(
    path.dirname(installedManifest),
  ).resolve(context(first.pluginId, project.manifestPath, "development"));
  assert.equal(installed?.provenance.kind, "installed");
  assert.equal(installed?.pluginVersion, "0.9.0");

  // Registry provider uses explicit controlled fetch, records provenance, and caches.
  let registryCalls = 0;
  const registryCache = path.join(root, "registry-cache");
  const registry = new RegistryContractBaselineProvider({
    endpoint: "https://registry.example/plugins/{pluginId}/previous",
    registryName: "test-registry",
    cacheDir: registryCache,
    cacheTtlMs: 60_000,
    fetch: async () => {
      registryCalls += 1;
      return new Response(
        JSON.stringify({
          pluginId: first.pluginId,
          pluginVersion: "0.8.0",
          publishedAt: "2026-08-01T00:00:00Z",
          contract: first.contract,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  const registryResolved = await registry.resolve(
    context(first.pluginId, project.manifestPath, "development"),
  );
  assert.equal(registryResolved?.provenance.kind, "registry");
  assert.equal(registryResolved?.provenance.registry, "test-registry");
  assert.equal(registryCalls, 1);
  const cachedRegistry = await registry.resolve(
    context(first.pluginId, project.manifestPath, "development"),
  );
  assert.equal(cachedRegistry?.provenance.cache, "fresh");
  assert.equal(
    registryCalls,
    1,
    "fresh registry cache must avoid repeated network requests",
  );

  // Offline development is functional. With no registry cache, resolution falls through to installed history.
  const offlineRegistry = new RegistryContractBaselineProvider({
    endpoint: "https://offline.example/{pluginId}",
    cacheDir: path.join(root, "empty-cache"),
    fetch: async () => {
      throw new Error("network must not be used in offline mode");
    },
  });
  const offlineResolution = await resolveContractBaseline({
    context: {
      ...context(first.pluginId, project.manifestPath, "development"),
      offline: true,
    },
    providers: [
      offlineRegistry,
      new InstalledPluginContractBaselineProvider(installedManifest),
    ],
  });
  assert.equal(offlineResolution.baseline?.provenance.kind, "installed");
  assert.ok(
    offlineResolution.attempts.some(
      (attempt) =>
        attempt.kind === "registry" && attempt.status === "not-found",
    ),
  );

  // Registry failure in normal development also falls through instead of blocking OSS work.
  const unavailableRegistry = new RegistryContractBaselineProvider({
    endpoint: "https://unavailable.example/{pluginId}",
    fetch: async () => {
      throw new Error("unavailable");
    },
  });
  const devFallback = await resolveContractBaseline({
    context: context(first.pluginId, project.manifestPath, "development"),
    providers: [
      unavailableRegistry,
      new InstalledPluginContractBaselineProvider(installedManifest),
    ],
  });
  assert.equal(devFallback.baseline?.provenance.kind, "installed");
  assert.ok(
    devFallback.attempts.some(
      (attempt) =>
        attempt.kind === "registry" && attempt.status === "unavailable",
    ),
  );

  // Slow registries are bounded in development and fall through rather than becoming startup/build blockers.
  const slowRegistry = new RegistryContractBaselineProvider({
    endpoint: "https://slow.example/{pluginId}",
    timeoutMs: 20,
    fetch: async (_input, init) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 5_000);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(init.signal?.reason ?? new Error("aborted"));
          },
          { once: true },
        );
      });
      throw new Error("unexpected completion");
    },
  });
  const slowStartedAt = Date.now();
  const slowFallback = await resolveContractBaseline({
    context: context(first.pluginId, project.manifestPath, "development"),
    providers: [
      slowRegistry,
      new InstalledPluginContractBaselineProvider(installedManifest),
    ],
  });
  assert.equal(slowFallback.baseline?.provenance.kind, "installed");
  assert.ok(
    Date.now() - slowStartedAt < 1_000,
    "registry timeout should bound development latency",
  );
  assert.ok(
    slowFallback.attempts.some(
      (attempt) =>
        attempt.kind === "registry" && attempt.status === "unavailable",
    ),
  );

  // Published destination history overrides a locally accepted repository baseline during publish validation.
  const oldContract = renamedContract(
    first.contract,
    "customer.detail.form.email",
    "customer.detail.form.legacy-email",
  );
  const publishRegistry = new RegistryContractBaselineProvider({
    endpoint: "https://publish.example/{pluginId}",
    fetch: async () =>
      new Response(
        JSON.stringify({
          pluginId: first.pluginId,
          version: "0.1.0",
          contract: oldContract,
        }),
        { status: 200 },
      ),
  });
  const publishResolution = await resolveContractBaseline({
    context: context(first.pluginId, project.manifestPath, "publish"),
    providers: [
      new RepositoryContractBaselineProvider(initialized.path),
      publishRegistry,
      new InstalledPluginContractBaselineProvider(installedManifest),
    ],
  });
  assert.equal(publishResolution.baseline?.provenance.kind, "registry");
  assert.ok(
    publishResolution.attempts.some(
      (attempt) =>
        attempt.kind === "repository" && attempt.status === "skipped",
    ),
  );
  const publishReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: first.contract,
    baseline: publishResolution.baseline,
    baselineResolution: publishResolution,
  });
  assert.equal(
    publishReport.breaking,
    true,
    "published history must expose the locally hidden rename",
  );

  // Publish validation may not silently fall back if authoritative registry history is unavailable.
  await assert.rejects(
    () =>
      resolveContractBaseline({
        context: context(first.pluginId, project.manifestPath, "publish"),
        providers: [
          new RepositoryContractBaselineProvider(initialized.path),
          unavailableRegistry,
        ],
      }),
    /authoritative/,
  );
  await assert.rejects(
    () =>
      resolveContractBaseline({
        context: {
          ...context(first.pluginId, project.manifestPath, "publish"),
          offline: true,
        },
        providers: [publishRegistry],
      }),
    /authoritative/,
  );

  // Field rename = remove + add + likely rename and therefore breaking.
  const fieldRenamedProject = createProject(
    path.join(root, "field-renamed"),
    source("primaryEmail", "save", "Save"),
  );
  const fieldRenamed = buildCurrentContractSnapshot(fieldRenamedProject);
  const fieldReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: fieldRenamed.contract,
    baseline: baseline(first),
  });
  assert.equal(fieldReport.breaking, true);
  assert.ok(
    fieldReport.removed.some(
      (change) => change.key === "customer.detail.form.email",
    ),
  );
  assert.ok(
    fieldReport.added.some(
      (change) => change.key === "customer.detail.form.primaryEmail",
    ),
  );
  assert.ok(
    fieldReport.likelyRenames.some(
      (rename) =>
        rename.from === "customer.detail.form.email" &&
        rename.to === "customer.detail.form.primaryEmail",
    ),
  );
  assert.throws(
    () => enforceStrictCompatibility(fieldReport),
    /Breaking extension-contract changes/,
  );

  // Action semantic rename is breaking unless the public identity is explicitly preserved.
  const actionRenamedProject = createProject(
    path.join(root, "action-renamed"),
    source("email", "persist", "Persist"),
  );
  const actionReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: buildCurrentContractSnapshot(actionRenamedProject).contract,
    baseline: baseline(first),
  });
  assert.equal(actionReport.breaking, true);
  assert.ok(
    actionReport.likelyRenames.some(
      (rename) =>
        rename.from.endsWith(".save") && rename.to.endsWith(".persist"),
    ),
  );

  const preservedProject = createProject(
    path.join(root, "action-preserved"),
    source("email", "persist", "Persist", ' extension="save"'),
  );
  const preservedReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: buildCurrentContractSnapshot(preservedProject).contract,
    baseline: baseline(first),
  });
  assert.equal(preservedReport.breaking, false);
  assert.ok(
    preservedReport.preserved.some(
      (change) => change.key === "customer.detail.form.save",
    ),
  );

  // Point and operation removals are breaking; additions remain non-breaking.
  const form = standardSurfaceDefinition("form", "customer.detail.form");
  const baselineFormContract = createCurrentExtensionContract({
    surfaces: [form],
  });
  const removedPoint = createCurrentExtensionContract({
    surfaces: [
      {
        ...form,
        points: form.points.filter((point) => point.key !== "fields"),
      },
    ],
  });
  const pointReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: removedPoint,
    baseline: baselineContract(first.pluginId, baselineFormContract),
  });
  assert.equal(pointReport.breaking, true);
  assert.ok(
    pointReport.changed[0]?.pointChanges?.some(
      (change) => change.key === "fields" && change.change === "removed",
    ),
  );

  const removedOperation = createCurrentExtensionContract({
    surfaces: [
      {
        ...form,
        operations: form.operations.filter(
          (operation) => operation !== "submit",
        ),
      },
    ],
  });
  const operationReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: removedOperation,
    baseline: baselineContract(first.pluginId, baselineFormContract),
  });
  assert.equal(operationReport.breaking, true);
  assert.ok(
    operationReport.changed[0]?.operationChanges?.some(
      (change) => change.key === "submit" && change.change === "removed",
    ),
  );

  const addedOperation = createCurrentExtensionContract({
    surfaces: [{ ...form, operations: [...form.operations, "validate"] }],
  });
  const addedOperationReport = compareExtensionContracts({
    pluginId: first.pluginId,
    current: addedOperation,
    baseline: baselineContract(first.pluginId, baselineFormContract),
  });
  assert.equal(addedOperationReport.breaking, false);

  // Repository update intentionally accepts the new history and normal builds never overwrite it.
  fs.writeFileSync(project.sourcePath, source("primaryEmail", "save", "Save"));
  const beforeUpdate = fs.readFileSync(initialized.path, "utf8");
  const breakingRepoCheck = await checkContractCompatibility({
    ...project,
    providers: [new RepositoryContractBaselineProvider()],
  });
  assert.equal(breakingRepoCheck.report.breaking, true);
  const removedEmail = breakingRepoCheck.report.removed.find(
    (change) => change.key === "customer.detail.form.email",
  );
  const addedPrimaryEmail = breakingRepoCheck.report.added.find(
    (change) => change.key === "customer.detail.form.primaryEmail",
  );
  assert.equal(removedEmail?.source?.baseline?.file, "CustomerDetail.tsx");
  assert.equal(addedPrimaryEmail?.source?.current?.file, "CustomerDetail.tsx");
  const breakingText = formatCompatibilityReport(breakingRepoCheck.report);
  assert.match(breakingText, /source: CustomerDetail\.tsx/);
  assert.match(breakingText, /from: CustomerDetail\.tsx/);
  assert.match(breakingText, /to: CustomerDetail\.tsx/);
  assert.equal(
    fs.readFileSync(initialized.path, "utf8"),
    beforeUpdate,
    "contract check must not mutate repository history",
  );
  updateRepositoryContractBaseline(project);
  const afterUpdate = await checkContractCompatibility({
    ...project,
    providers: [new RepositoryContractBaselineProvider()],
  });
  assert.equal(afterUpdate.report.status, "compatible");

  // Current Extension Contract generation is independent from provider availability.
  const afterProviders = buildCurrentContractSnapshot(project).contract;
  const randomExplicit = path.join(root, "unrelated.contract.json");
  writeContractBaselineFile(
    randomExplicit,
    createRepositoryBaselineFile(
      buildCurrentContractSnapshot(formattedProject),
    ),
  );
  await resolveContractBaseline({
    context: context(first.pluginId, project.manifestPath, "development"),
    providers: [new ExplicitContractBaselineProvider(randomExplicit)],
  });
  assert.deepEqual(
    buildCurrentContractSnapshot(project).contract,
    afterProviders,
  );

  // Canonical baseline output ordering is predictable regardless of input ordering.
  const reversed = {
    ...first,
    contract: {
      surfaces: [...first.contract.surfaces].reverse(),
      events: [...first.contract.events].reverse(),
      providers: [...first.contract.providers].reverse(),
    },
  };
  assert.deepEqual(
    createRepositoryBaselineFile(reversed),
    createRepositoryBaselineFile(first),
  );

  // Avoid a false lint/unused warning while also asserting the project root shape.
  assert.equal(path.resolve(repoFile), path.dirname(project.manifestPath));
}

function createProject(
  root: string,
  sourceText: string,
): {
  sourceDir: string;
  manifestPath: string;
  sourcePath: string;
  projectRoot: string;
} {
  const sourceDir = path.join(root, "frontend", "src");
  const manifestPath = path.join(root, "manifest.source.json");
  const sourcePath = path.join(sourceDir, "CustomerDetail.tsx");
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(sourcePath, sourceText);
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(
      {
        key: "plugmatica.customer",
        version: "1.0.0",
        frontend: {},
      },
      null,
      2,
    )}\n`,
  );
  return { sourceDir, manifestPath, sourcePath, projectRoot: root };
}

function source(
  field: string,
  action: string,
  label: string,
  buttonExtra = "",
): string {
  return `
import { Form, Button } from "@plugmatica/ui-kit";
const actions = { ${action}: async () => undefined };
export function CustomerDetail() {
  return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
    <Form.Input name="${field}" label="${label}" />
    <Button${buttonExtra} action={actions.${action}}>${label}</Button>
  </Form>;
}
`;
}

function context(
  pluginId: string,
  manifestPath: string,
  mode: "development" | "publish",
): ContractBaselineContext {
  return {
    pluginId,
    projectRoot: path.dirname(manifestPath),
    manifestPath,
    mode,
  };
}

function baseline(
  snapshot: ReturnType<typeof buildCurrentContractSnapshot>,
): ContractBaseline {
  return baselineContract(
    snapshot.pluginId,
    snapshot.contract,
    snapshot.pluginVersion,
  );
}

function baselineContract(
  pluginId: string,
  contract: CurrentExtensionContract,
  pluginVersion?: string,
): ContractBaseline {
  return {
    pluginId,
    ...(pluginVersion ? { pluginVersion } : {}),
    contract,
    provenance: {
      kind: "repository",
      description: "test baseline",
      ...(pluginVersion ? { pluginVersion } : {}),
    },
  };
}

function renamedContract(
  contract: CurrentExtensionContract,
  from: string,
  to: string,
): CurrentExtensionContract {
  return createCurrentExtensionContract({
    surfaces: contract.surfaces.map((surface) => ({
      ...surface,
      key: surface.key === from ? to : surface.key,
    })) as any,
    events: contract.events as any,
    providers: contract.providers as any,
  });
}

function manifestWithContract(
  pluginId: string,
  version: string,
  contract: CurrentExtensionContract,
): Record<string, unknown> {
  return {
    manifestVersion: PLUGIN_MANIFEST_VERSION,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    key: pluginId,
    version,
    frontend: {
      extensionSurfaces: contract.surfaces,
      extensionEvents: contract.events,
      extensionProviders: contract.providers,
    },
  };
}

// Public backend workflow history is a compatibility contract, not another test owner.
vitestTest(
  "backend workflow compatibility rejects removals and unversioned fingerprints",
  () => {
    const node = (version = 1, fingerprint = "a") => ({
      nodeType: "acme.orders:action:create",
      contractVersion: version,
      contractFingerprint: fingerprint,
    });
    const oldNode = { workflowNodes: [node()], events: [] };
    const removed = compareBackendWorkflowCompatibility(oldNode, {
      workflowNodes: [],
      events: [],
    });
    assert.equal(removed.status, "breaking");
    assert.match(removed.changes[0].reason, /Published workflows/);
    assert.equal(
      compareBackendWorkflowCompatibility(oldNode, {
        workflowNodes: [node(1, "b")],
        events: [],
      }).status,
      "breaking",
    );
    assert.equal(
      compareBackendWorkflowCompatibility(oldNode, {
        workflowNodes: [node(2, "b")],
        events: [],
      }).status,
      "compatible",
    );
    const previousEvent = {
      key: "order.created",
      contractVersion: 1,
      contractFingerprint: "e1",
      workflow: { triggerable: true, publishable: true },
    };
    const revocation = compareBackendWorkflowCompatibility(
      { workflowNodes: [], events: [previousEvent] },
      {
        workflowNodes: [],
        events: [
          {
            ...previousEvent,
            workflow: { triggerable: false, publishable: false },
          },
        ],
      },
    );
    assert.equal(revocation.status, "breaking");
    assert.equal(revocation.changes.filter((item) => item.breaking).length, 2);
  },
);
