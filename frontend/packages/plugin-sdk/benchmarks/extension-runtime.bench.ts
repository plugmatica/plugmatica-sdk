import { performance } from "node:perf_hooks";
import type { RuntimeExtension } from "@plugmatica/core-sdk";
import { mergeOrderedItems } from "@plugmatica/ui-kit/host";

import { FederatedModuleCache } from "../src/FederatedModuleCache";
import { createExtensionIndex } from "../src/ExtensionIndex";
import { ExtensionExecutionRuntime } from "../src/ExtensionExecutionRuntime";
import { UiExtensionResolver } from "../src/UiExtensionResolver";

type Scenario = Readonly<{ plugins: number; contributions: number }>;

const scenarios: readonly Scenario[] = [
  { plugins: 10, contributions: 1_000 },
  { plugins: 100, contributions: 1_000 },
  { plugins: 300, contributions: 5_000 },
];

const results = scenarios.map(runIndexScenario);
const zeroExtensionPage = await runZeroExtensionPageScenario();
const federation = await runFederationScenario();
const orderedCollections = runOrderedCollectionScenario();
const repeatedInstances = await runRepeatedInstanceScenario();
const operationPipeline = await runOperationPipelineScenario();

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  index: results,
  zeroExtensionPage,
  federation,
  orderedCollections,
  repeatedInstances,
  operationPipeline,
};

console.log(JSON.stringify(report, null, 2));

if (process.argv.includes("--check")) assertPerformanceBudget(report);

function runIndexScenario(scenario: Scenario) {
  const fixture = createFixture(scenario.plugins, scenario.contributions);
  const heapBefore = process.memoryUsage().heapUsed;
  const buildStarted = performance.now();
  const index = createExtensionIndex(fixture);
  const buildMs = performance.now() - buildStarted;
  const heapAfter = process.memoryUsage().heapUsed;

  const lookupStarted = performance.now();
  let matched = 0;
  for (let iteration = 0; iteration < 100_000; iteration += 1) {
    const plugin = iteration % scenario.plugins;
    const entity = iteration % Math.min(500, scenario.contributions);
    matched += index.ui(
      `plugmatica.target.${plugin}`,
      "tabs",
      `entity.${entity}.tabs`,
      iteration % 2 === 0 ? "items" : "actions",
    ).length;
  }
  const lookupMs = performance.now() - lookupStarted;

  // Page startup is intentionally index + target matching only. No federation
  // module is touched until a rendered surface asks the resolver for matches.
  const pageStarted = performance.now();
  const pageMatches = index.ui(
    "plugmatica.target.0",
    "tabs",
    "entity.0.tabs",
    "items",
  );
  const pageStartupMs = performance.now() - pageStarted;

  return {
    ...scenario,
    indexBuildMs: round(buildMs),
    indexHeapDeltaBytes: heapAfter - heapBefore,
    lookup100kMs: round(lookupMs),
    averageLookupMicros: round((lookupMs * 1000) / 100_000, 4),
    pageStartupLookupMs: round(pageStartupMs, 4),
    pageMatchedContributions: pageMatches.length,
    startupModuleLoads: 0,
    matchedAccumulator: matched,
    stats: index.stats,
  };
}

async function runZeroExtensionPageScenario() {
  const index = createExtensionIndex([]);
  let runtimeEvents = 0;
  let moduleLoads = 0;
  const observer = {
    emit: () => {
      runtimeEvents += 1;
    },
  };
  const ownerContext = {
    plugin: { identifier: "plugmatica.customer", version: "1.0.0" },
    session: {},
    i18n: { ensureReady: async () => undefined },
  } as any;
  const resolver = new UiExtensionResolver({
    targetPluginIdentifier: "plugmatica.customer",
    extensionIndex: index,
    ownerContext,
    observer,
    resolveRemote: () => null,
    resolveContext: () => ownerContext,
    loadModule: async () => {
      moduleLoads += 1;
      return {};
    },
  });
  const execution = new ExtensionExecutionRuntime({
    targetPluginIdentifier: "plugmatica.customer",
    extensionIndex: index,
    ownerContext,
    observer,
    resolveRemote: () => null,
    resolveContext: () => ownerContext,
    loadModule: async () => {
      moduleLoads += 1;
      return {};
    },
  });

  const tablePoints = [
    "toolbar.before",
    "toolbar.actions",
    "toolbar.after",
    "columns",
    "row.actions",
    "empty.before",
    "empty.after",
    "footer.before",
    "footer.after",
  ] as const;

  const started = performance.now();
  for (let table = 0; table < 60; table += 1) {
    for (const point of tablePoints) {
      await resolver.resolveRenderableSettled({
        surface: "table",
        surfaceKey: `customer.table.${table}`,
        point,
      });
    }
  }

  for (let operation = 0; operation < 180; operation += 1) {
    await execution.runOperation({
      surface: "table",
      surfaceKey: `customer.table.${operation % 60}`,
      operation: "refresh",
      payload: null,
      execute: async () => undefined,
    });
  }

  for (let iteration = 0; iteration < 60; iteration += 1) {
    await execution.emitEvent({ event: "customer.empty", payload: null });
    await execution.resolveProviders({
      provider: "customer.empty",
      request: null,
    });
  }
  const elapsedMs = performance.now() - started;

  if (runtimeEvents !== 0 || moduleLoads !== 0) {
    throw new Error(
      `Zero-extension page performed avoidable runtime work: ${runtimeEvents} event(s), ${moduleLoads} module load(s).`,
    );
  }

  return {
    semanticTables: 60,
    uiPointResolutions: 60 * tablePoints.length,
    ownerOperations: 180,
    emptyEvents: 60,
    emptyProviderResolutions: 60,
    elapsedMs: round(elapsedMs),
    runtimeEvents,
    moduleLoads,
  };
}

async function runFederationScenario() {
  const cache = new FederatedModuleCache();
  let loads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const loader = async () => {
    loads += 1;
    await gate;
    return { render: () => null };
  };

  const started = performance.now();
  const requests = Array.from({ length: 100 }, () =>
    cache.load("plugmatica.example::remote::plugin", loader),
  );
  await Promise.resolve();
  const inFlightLoads = loads;
  release();
  await Promise.all(requests);
  const concurrentMs = performance.now() - started;

  const cachedStarted = performance.now();
  for (let index = 0; index < 10_000; index += 1) {
    await cache.load("plugmatica.example::remote::plugin", loader);
  }
  const cached10kMs = performance.now() - cachedStarted;

  return {
    simultaneousRequests: 100,
    underlyingLoadsWhileInFlight: inFlightLoads,
    concurrentResolutionMs: round(concurrentMs),
    cached10kMs: round(cached10kMs),
    underlyingLoadsTotal: loads,
    stats: cache.stats,
  };
}

function runOrderedCollectionScenario() {
  const owner = Array.from({ length: 100 }, (_, index) => ({
    key: `owner-${index}`,
    order: (index + 1) * 1000,
    value: index,
  }));
  const extensions = Array.from({ length: 20 }, (_, index) => ({
    key: `extension-${index}`,
    order: 50_000 + index,
    placement: { after: index === 0 ? "owner-49" : `extension-${index - 1}` },
    value: 1000 + index,
  }));
  const started = performance.now();
  let itemCount = 0;
  for (let iteration = 0; iteration < 2_000; iteration += 1) {
    itemCount += mergeOrderedItems(owner, extensions).length;
  }
  return {
    ownerItems: owner.length,
    contributions: extensions.length,
    iterations: 2_000,
    elapsedMs: round(performance.now() - started),
    mergedItemsAccumulator: itemCount,
  };
}

async function runRepeatedInstanceScenario() {
  const contributions = 10;
  const extensions = Array.from({ length: contributions }, (_, index) => ({
    id: `instance-extension-${index}`,
    pluginIdentifier: `plugmatica.source.${index}`,
    pluginVersion: "1.0.0",
    targetPluginIdentifier: "plugmatica.customer",
    extensionKey: `instance-extension-${index}`,
    module: `./instance-extension-${index}`,
    order: index,
    contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
    kind: "ui",
    target: { surface: "tabs", key: "customer.detail.tabs", point: "items" },
  })) as RuntimeExtension[];
  const index = createExtensionIndex(extensions);
  const ownerContext = benchmarkContext("plugmatica.customer");
  let moduleLoads = 0;
  const resolver = new UiExtensionResolver({
    targetPluginIdentifier: "plugmatica.customer",
    extensionIndex: index,
    ownerContext,
    resolveRemote: () => null,
    resolveContext: (item) => benchmarkContext(item.pluginIdentifier),
    loadModule: async (_plugin, module) => {
      moduleLoads += 1;
      const key = module.replace("./instance-extension-", "instance-");
      return { default: { contribute: () => ({ key, render: () => null }) } };
    },
  });
  const started = performance.now();
  let resolved = 0;
  for (let instance = 0; instance < 500; instance += 1) {
    resolved += (
      await resolver.resolveContributions({
        surface: "tabs",
        surfaceKey: "customer.detail.tabs",
        point: "items",
        instanceKey: `CUS-${instance}`,
        extensionContext: { customerId: `CUS-${instance}` },
        payload: { value: "overview" },
      })
    ).length;
  }
  return {
    publicSurfaces: 1,
    runtimeInstances: 500,
    contributors: contributions,
    elapsedMs: round(performance.now() - started),
    resolvedContributions: resolved,
    moduleLoads,
    manifestTargetsPerInstance: 0,
  };
}

async function runOperationPipelineScenario() {
  const hookCount = 20;
  const extensions = Array.from({ length: hookCount }, (_, index) => ({
    id: `hook-${index}`,
    pluginIdentifier: `plugmatica.source.${index}`,
    pluginVersion: "1.0.0",
    targetPluginIdentifier: "plugmatica.customer",
    extensionKey: `hook-${index}`,
    module: `./hook-${index}`,
    order: index,
    contract: { id: "plugmatica.ui.form", version: "^1.0.0" },
    kind: "operation_hook",
    target: {
      surface: "form",
      key: "customer.detail.form",
      operation: "submit",
    },
    phases: ["before"],
  })) as RuntimeExtension[];
  const index = createExtensionIndex(extensions);
  const ownerContext = benchmarkContext("plugmatica.customer");
  let observerEvents = 0;
  const execution = new ExtensionExecutionRuntime({
    targetPluginIdentifier: "plugmatica.customer",
    extensionIndex: index,
    ownerContext,
    observer: {
      emit: () => {
        observerEvents += 1;
      },
    },
    resolveRemote: () => null,
    resolveContext: (item) => benchmarkContext(item.pluginIdentifier),
    loadModule: async () => ({
      default: {
        before: ({ payload }: { payload: Record<string, number> }) => ({
          kind: "continue" as const,
          payload: { ...payload, count: (payload.count ?? 0) + 1 },
        }),
      },
    }),
  });
  const started = performance.now();
  let finalCount = 0;
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const result = await execution.runOperation({
      surface: "form",
      surfaceKey: "customer.detail.form",
      operation: "submit",
      payload: { count: 0 },
      execute: async (payload) => payload,
    });
    finalCount += result.result?.count ?? 0;
  }
  return {
    contributors: hookCount,
    operations: 200,
    elapsedMs: round(performance.now() - started),
    observerEvents,
    expectedHookApplications: hookCount * 200,
    hookApplicationsObservedThroughResult: finalCount,
  };
}

function benchmarkContext(identifier: string) {
  return {
    plugin: { identifier, version: "1.0.0" },
    session: {},
    i18n: { ensureReady: async () => undefined, t: (key: string) => key },
  } as any;
}

type BenchmarkReport = typeof report;

function assertPerformanceBudget(value: BenchmarkReport): void {
  const failures: string[] = [];
  const largest = value.index.at(-1)!;
  check(failures, "5k extension index build", largest.indexBuildMs, 2_000);
  check(failures, "100k indexed lookups", largest.lookup100kMs, 2_000);
  check(
    failures,
    "zero-extension semantic page",
    value.zeroExtensionPage.elapsedMs,
    1_000,
  );
  check(
    failures,
    "2k ordered collection merges",
    value.orderedCollections.elapsedMs,
    2_000,
  );
  check(
    failures,
    "500 repeated instances",
    value.repeatedInstances.elapsedMs,
    5_000,
  );
  check(
    failures,
    "200 operations with 20 hooks",
    value.operationPipeline.elapsedMs,
    5_000,
  );
  if (
    value.zeroExtensionPage.runtimeEvents !== 0 ||
    value.zeroExtensionPage.moduleLoads !== 0
  ) {
    failures.push(
      "zero-extension page must emit no runtime events and load no extension modules",
    );
  }
  if (
    value.federation.underlyingLoadsWhileInFlight !== 1 ||
    value.federation.underlyingLoadsTotal !== 1
  ) {
    failures.push(
      "federated module cache must deduplicate in-flight and cached loads",
    );
  }
  if (value.repeatedInstances.resolvedContributions !== 5_000) {
    failures.push(
      "repeated-instance scenario did not resolve the expected contribution count",
    );
  }
  if (value.operationPipeline.hookApplicationsObservedThroughResult !== 4_000) {
    failures.push(
      "operation pipeline did not apply every hook deterministically",
    );
  }
  if (failures.length > 0) {
    throw new Error(
      `Extensibility performance budget failed:\n- ${failures.join("\n- ")}`,
    );
  }
}

function check(
  failures: string[],
  label: string,
  actual: number,
  maximum: number,
): void {
  if (actual > maximum)
    failures.push(`${label}: ${actual}ms exceeded ${maximum}ms budget`);
}

function createFixture(
  pluginCount: number,
  contributionCount: number,
): RuntimeExtension[] {
  return Array.from({ length: contributionCount }, (_, index) => ({
    id: `extension-${String(index).padStart(5, "0")}`,
    pluginIdentifier: `plugmatica.source.${index % pluginCount}`,
    pluginVersion: "1.0.0",
    targetPluginIdentifier: `plugmatica.target.${index % pluginCount}`,
    extensionKey: `extension-${index}`,
    module: `./extensions/extension-${index}`,
    order: index % 20,
    contract: { id: "plugmatica.tabs.items", version: "^1.0.0" },
    kind: "ui",
    target: {
      surface: "tabs",
      key: `entity.${index % Math.min(500, contributionCount)}.tabs`,
      point: index % 2 === 0 ? "items" : "actions",
    },
  })) as RuntimeExtension[];
}

function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
