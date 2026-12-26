import assert from "node:assert/strict";
import type {
  RuntimeEventHandlerExtension,
  RuntimeProviderExtension,
} from "@plugmatica/core-sdk";
import { test } from "vitest";

import { createExtensionIndex } from "./ExtensionIndex";
import { ExtensionExecutionRuntime } from "./ExtensionExecutionRuntime";
import type { PluginRenderContext } from "./types";

test("event and provider dispatch share loading and isolation without changing contracts", async () => {
  const descriptor = (
    kind: "event_handler" | "provider",
    id: string,
    order: number,
  ) => ({
    kind,
    id,
    order,
    pluginIdentifier: `plugmatica.${id}`,
    targetPluginIdentifier: "plugmatica.owner",
    pluginVersion: "1.0.0",
    extensionKey: id,
    module: `./${id}`,
    contract: { id: "plugmatica.test", version: "^1.0.0" },
    target:
      kind === "event_handler" ? { event: "saved" } : { provider: "lookup" },
  });
  const index = createExtensionIndex([
    descriptor("event_handler", "event-ok", 1) as RuntimeEventHandlerExtension,
    descriptor("event_handler", "event-bad", 2) as RuntimeEventHandlerExtension,
    descriptor("provider", "provider-ok", 1) as RuntimeProviderExtension,
    descriptor("provider", "provider-bad", 2) as RuntimeProviderExtension,
  ]);
  const calls: string[] = [];
  const observations: Array<{
    area: string;
    status?: string;
    action: string;
    event?: string;
    provider?: string;
    details?: Record<string, unknown>;
  }> = [];
  const context = {
    i18n: {
      ensureReady: async () => {
        calls.push("i18n");
      },
    },
  } as unknown as PluginRenderContext;
  const modules: Record<string, unknown> = {
    "./event-ok": {
      default: {
        extension: {
          handle: async ({ payload }: { payload: number }) => {
            calls.push(`event:${payload}`);
          },
        },
      },
    },
    "./event-bad": { default: {} },
    "./provider-ok": {
      extension: {
        provide: async ({ request }: { request: number }) => {
          calls.push(`provider:${request}`);
          return request + 1;
        },
      },
    },
    "./provider-bad": { default: {} },
  };
  const execution = new ExtensionExecutionRuntime({
    targetPluginIdentifier: "plugmatica.owner",
    extensionIndex: index,
    ownerContext: context,
    observer: { emit: (event) => observations.push(event) },
    resolveRemote: () => null,
    resolveContext: () => context,
    loadModule: async (_plugin, module) => {
      calls.push(`load:${module}`);
      return modules[module];
    },
  });
  await execution.emitEvent({ event: "saved", payload: 7 });
  assert.deepEqual(
    await execution.resolveProviders<number, number>({
      provider: "lookup",
      request: 9,
    }),
    [10],
  );
  assert.deepEqual(calls, [
    "i18n",
    "load:./event-ok",
    "event:7",
    "i18n",
    "load:./event-bad",
    "i18n",
    "load:./provider-ok",
    "provider:9",
    "i18n",
    "load:./provider-bad",
  ]);
  assert.deepEqual(
    observations
      .filter((event) => event.area === "event_handler")
      .map((event) => event.status),
    ["started", "completed", "failed"],
  );
  assert.deepEqual(
    observations
      .filter((event) => event.area === "provider")
      .map((event) => event.status),
    ["started", "completed", "failed"],
  );
  assert.equal(observations[0]?.event, "saved");
  assert.equal(observations[0]?.details?.handlerCount, 2);
  assert.equal(observations[3]?.provider, "lookup");
  assert.equal(observations[3]?.details?.providerCount, 2);
  const count = calls.length;
  await assert.rejects(
    execution.emitEvent({
      event: "saved",
      payload: 1,
      signal: AbortSignal.abort(),
    }),
    { name: "AbortError" },
  );
  assert.equal(
    calls.length,
    count,
    "an aborted dispatch must never resolve an extension context or load a module",
  );
});
