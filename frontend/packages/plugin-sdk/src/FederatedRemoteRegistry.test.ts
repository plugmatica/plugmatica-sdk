import assert from "node:assert/strict";
import { FederatedRemoteRegistry } from "./FederatedRemoteRegistry";
import { test } from "vitest";

test("FederatedRemoteRegistry runtime and contract behavior", async () => {
  const registry = new FederatedRemoteRegistry();
  const calls: Array<{ name: string; entry: string; force: boolean }> = [];
  const removed: string[] = [];
  const adapter = {
    register(v: { name: string; entry: string }, force: boolean) {
      calls.push({ ...v, force });
    },
    unregister(name: string) {
      removed.push(name);
    },
  };
  const first = registry.ensure(adapter, {
    pluginIdentifier: "plugmatica.customer",
    producerName: "customer",
    entry: "/v1/remoteEntry.js",
  });
  assert.equal(first.replaced, false);
  for (let version = 2; version <= 60; version += 1)
    registry.ensure(adapter, {
      pluginIdentifier: "plugmatica.customer",
      producerName: "customer",
      entry: `/v${version}/remoteEntry.js`,
    });
  assert.equal(registry.stats.registrations, 1);
  assert.equal(registry.stats.generations[0]?.generation, 60);
  assert.equal(calls.length, 60);
  assert.equal(calls[0]?.force, false);
  assert.ok(calls.slice(1).every((v) => v.force));
  registry.ensure(adapter, {
    pluginIdentifier: "plugmatica.documents",
    producerName: "documents",
    entry: "/v1/remoteEntry.js",
  });
  registry.invalidatePlugin(adapter, "plugmatica.customer");
  assert.equal(registry.stats.registrations, 1);
  assert.equal(
    registry.stats.generations[0]?.pluginIdentifier,
    "plugmatica.documents",
  );
  assert.ok(removed.includes(first.registration.registrationName));
  registry.reset(adapter);
  assert.equal(registry.stats.registrations, 0);

  // A third-party Customer extender is installed and retired independently.
  // Registering/removing its remote must not mutate the unchanged Customer
  // provider registration or the registrations of other installed plugins.
  const customer = registry.ensure(adapter, {
    pluginIdentifier: "plugmatica.customer",
    producerName: "customer",
    entry: "/plugins/plugmatica.customer/remoteEntry.js",
  });
  const external = registry.ensure(adapter, {
    pluginIdentifier: "independent.customer-addon",
    producerName: "independent_customer_addon",
    entry: "/plugins/independent.customer-addon/1/remoteEntry.js",
  });
  assert.equal(registry.stats.registrations, 2);
  assert.notEqual(
    customer.registration.registrationName,
    external.registration.registrationName,
  );
  registry.invalidatePlugin(adapter, "independent.customer-addon");
  assert.deepEqual(
    registry.stats.generations.map((value) => value.pluginIdentifier),
    ["plugmatica.customer"],
  );
  assert.ok(removed.includes(external.registration.registrationName));
  const reinstalled = registry.ensure(adapter, {
    pluginIdentifier: "independent.customer-addon",
    producerName: "independent_customer_addon",
    entry: "/plugins/independent.customer-addon/2/remoteEntry.js",
  });
  assert.equal(
    reinstalled.registration.registrationName,
    external.registration.registrationName,
  );
  assert.equal(registry.stats.registrations, 2);
  assert.equal(
    registry.stats.generations.find(
      (value) => value.pluginIdentifier === "plugmatica.customer",
    )?.entry,
    customer.registration.entry,
    "Customer must never be rewritten to install a third-party extender",
  );
  registry.reset(adapter);
  assert.equal(registry.stats.registrations, 0);
});
