import assert from "node:assert/strict";

import { FederatedModuleCache } from "./FederatedModuleCache";
import { test } from "vitest";

test("FederatedModuleCache runtime and contract behavior", async () => {
  const cache = new FederatedModuleCache();
  let loads = 0;
  let release!: (value: string) => void;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const loader = async () => {
    loads += 1;
    return gate;
  };

  const first = cache.load("plugin::module", loader);
  const second = cache.load("plugin::module", loader);
  assert.equal(loads, 0, "loader starts in the next microtask");
  await Promise.resolve();
  assert.equal(loads, 1, "simultaneous callers must share one load");
  assert.equal(cache.stats.inFlightEntries, 1);
  assert.equal(cache.stats.inFlightJoins, 1);
  release("module-value");
  assert.equal(await first, "module-value");
  assert.equal(await second, "module-value");
  assert.equal(cache.stats.inFlightEntries, 0);
  assert.equal(cache.stats.resolvedEntries, 1);

  assert.equal(
    await cache.load("plugin::module", async () => {
      loads += 1;
      return "unexpected";
    }),
    "module-value",
  );
  assert.equal(loads, 1, "resolved cache must avoid another module load");
  assert.equal(cache.stats.hits, 1);

  let failureLoads = 0;
  await assert.rejects(
    cache.load("plugin::broken", async () => {
      failureLoads += 1;
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.equal(
    cache.has("plugin::broken"),
    false,
    "failed loads must not poison retry",
  );
  assert.equal(
    await cache.load("plugin::broken", async () => {
      failureLoads += 1;
      return "recovered";
    }),
    "recovered",
  );
  assert.equal(failureLoads, 2);
  assert.equal(cache.stats.loadsFailed, 1);

  assert.equal(cache.invalidate("plugin::module"), true);
  assert.equal(cache.has("plugin::module"), false);

  let releaseStale!: (value: string) => void;
  const staleGate = new Promise<string>((resolve) => {
    releaseStale = resolve;
  });
  const stale = cache.load("plugin::refresh", async () => staleGate);
  await Promise.resolve();
  assert.equal(cache.invalidate("plugin::refresh"), true);
  const fresh = cache.load("plugin::refresh", async () => "fresh");
  assert.equal(await fresh, "fresh");
  releaseStale("stale");
  assert.equal(
    await stale,
    "stale",
    "existing caller still receives its original result",
  );
  assert.equal(
    await cache.load("plugin::refresh", async () => "unexpected"),
    "fresh",
    "stale in-flight completion must not overwrite a newer cache generation",
  );

  // Installed third-party remotes can be replaced or removed while the host
  // is still awaiting their import. The loader may resolve for its original
  // caller, but must not reintroduce that module into a fresh installation.
  let resolveRetired!: (value: { default: () => string }) => void;
  const retiredResult = new Promise<{ default: () => string }>((resolve) => {
    resolveRetired = resolve;
  });
  const retiredKey =
    "independent.customer-addon::addon::ExternalCustomerTab::v1";
  const retired = cache.load(retiredKey, () => retiredResult);
  await Promise.resolve();
  assert.equal(
    cache.invalidateWhere((key) =>
      key.startsWith("independent.customer-addon::"),
    ),
    1,
  );
  const activeKey =
    "independent.customer-addon::addon::ExternalCustomerTab::v2";
  const currentModule = { default: () => "current" };
  const current = await cache.load(activeKey, async () => currentModule);
  assert.equal(cache.isCurrentResolved(activeKey, current), true);
  const obsolete = { default: () => "obsolete" };
  resolveRetired(obsolete);
  assert.equal(await retired, obsolete);
  assert.equal(cache.isCurrentResolved(retiredKey, obsolete), false);
  assert.equal(cache.isCurrentResolved(activeKey, obsolete), false);
  assert.equal(cache.isCurrentResolved(activeKey, currentModule), true);

  cache.clear();
  assert.equal(cache.isCurrentResolved(activeKey, currentModule), false);
  const restored = await cache.load(activeKey, async () => currentModule);
  assert.equal(cache.isCurrentResolved(activeKey, restored), true);
  assert.equal(cache.invalidate(activeKey), true);
  assert.equal(cache.isCurrentResolved(activeKey, restored), false);

  cache.reset();
  assert.deepEqual(cache.stats, {
    resolvedEntries: 0,
    inFlightEntries: 0,
    hits: 0,
    inFlightJoins: 0,
    misses: 0,
    loadsStarted: 0,
    loadsCompleted: 0,
    loadsFailed: 0,
  });
});
