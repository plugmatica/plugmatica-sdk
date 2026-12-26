import assert from "node:assert/strict";
import { test } from "vitest";
import { FederatedPluginLifecycle } from "./FederatedPluginLifecycle.ts";

test("an independent extender invalidates its mounted subscribers, not its provider", () => {
  const lifecycle = new FederatedPluginLifecycle();
  const owner = "plugmatica.customer";
  const addon = "outside.customer-addon";
  const events = [];
  const unsubscribeOwner = lifecycle.subscribe(owner, () => events.push(owner));
  const unsubscribeAddon = lifecycle.subscribe(addon, () => events.push(addon));
  const firstOwner = lifecycle.revision(owner);
  const firstAddon = lifecycle.revision(addon);
  lifecycle.invalidate(addon);
  assert.deepEqual(events, [addon]);
  assert.equal(lifecycle.revision(owner), firstOwner);
  assert.notEqual(lifecycle.revision(addon), firstAddon);
  unsubscribeAddon();
  lifecycle.invalidate(addon);
  assert.deepEqual(events, [addon]);
  unsubscribeOwner();
});

test("same-key reinstall increments revision and reset invalidates all mounted consumers", () => {
  const lifecycle = new FederatedPluginLifecycle();
  const events = [];
  lifecycle.subscribe("addon", () => events.push("addon"));
  lifecycle.subscribe("provider", () => events.push("provider"));
  lifecycle.invalidate("addon");
  const old = lifecycle.revision("addon");
  lifecycle.invalidate("addon");
  assert.notEqual(lifecycle.revision("addon"), old);
  const addonBeforeReset = lifecycle.revision("addon");
  const ownerBeforeReset = lifecycle.revision("provider");
  lifecycle.reset();
  assert.notEqual(lifecycle.revision("addon"), addonBeforeReset);
  assert.notEqual(lifecycle.revision("provider"), ownerBeforeReset);
  assert.deepEqual(events, ["addon", "addon", "addon", "provider"]);
  // A global reset followed by another local invalidation stays monotonic.
  const resetRevision = lifecycle.revision("addon");
  lifecycle.invalidate("addon");
  assert.ok(lifecycle.revision("addon") > resetRevision);
});

test("retired in-flight module cannot become current after a same-key reinstall", async () => {
  const { FederatedModuleCache } = await import("./FederatedModuleCache.ts");
  const cache = new FederatedModuleCache();
  const lifecycle = new FederatedPluginLifecycle();
  const key = "independent.addon::same-remote";
  const addon = "independent.addon";
  const firstRevision = lifecycle.revision(addon);
  let finishOld;
  const oldGate = new Promise((resolve) => {
    finishOld = resolve;
  });
  const oldRequest = cache.load(key, () => oldGate);
  await Promise.resolve();
  assert.equal(cache.invalidate(key), true);
  lifecycle.invalidate(addon);
  const secondRevision = lifecycle.revision(addon);
  assert.notEqual(firstRevision, secondRevision);
  const activeModule = { default: () => "active" };
  assert.equal(await cache.load(key, async () => activeModule), activeModule);
  const retiredModule = { default: () => "retired" };
  finishOld(retiredModule);
  assert.equal(await oldRequest, retiredModule, "older callers may finish");
  assert.equal(cache.isCurrentResolved(key, retiredModule), false);
  assert.equal(cache.isCurrentResolved(key, activeModule), true);
  assert.equal(lifecycle.revision(addon), secondRevision);
});
