// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  usePluginExtensions,
  usePluginRouteMatch,
} from "@plugmatica/plugin-sdk";
import { ExtensionHost } from "@plugmatica/plugin-sdk/host";

import {
  createCallLog,
  createFakePluginRuntime,
  createInMemoryModuleRegistry,
  createMockEntityApi,
  createMockScopedPluginApi,
  eventHandlerFixture,
  operationHookFixture,
  providerFixture,
  renderPlugin,
  uiExtensionFixture,
} from "./index";

function ExtensionPoint() {
  const extensions = usePluginExtensions();
  return (
    <>
      {extensions.renderUi({
        surface: "tabs",
        surfaceKey: "customer.detail.tabs",
        point: "items",
        loadingFallback: <span>Loading</span>,
      })}
    </>
  );
}

afterEach(() => {
  cleanup();
});

describe("@plugmatica/plugin-testing", () => {
  it("makes a host-supplied guest reset available to plugin runtime hooks", async () => {
    const reset = vi.fn(async () => undefined);
    const guest = {
      mode: "kiosk" as const,
      exposureKey: "checkin-entry",
      reset,
    };
    const fake = createFakePluginRuntime({ guest });
    expect(fake.runtime.guest).toBe(guest);
    expect(fake.context.guest).toBe(guest);
    await fake.runtime.guest?.reset();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(createFakePluginRuntime().runtime.guest).toBeUndefined();
  });

  it("renders real extension contributions with in-memory federation", async () => {
    const item = uiExtensionFixture({
      id: "documents",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(item.pluginIdentifier, item.module, {
      render: () => <div>Customer documents</div>,
    });
    renderPlugin(<ExtensionPoint />, {
      pluginIdentifier: "plugmatica.customer",
      extensions: [item],
      modules,
    });
    expect(await screen.findByText("Customer documents")).toBeTruthy();
  });

  it("isolates missing UI modules", async () => {
    const item = uiExtensionFixture({
      id: "missing",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
    });
    renderPlugin(<ExtensionPoint />, {
      pluginIdentifier: "plugmatica.customer",
      extensions: [item],
    });
    await waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
  });

  it("does not load inactive UI surfaces", async () => {
    const item = uiExtensionFixture({
      id: "inactive",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(item.pluginIdentifier, item.module, {
      render: () => <div>Should not load</div>,
    });
    const fake = createFakePluginRuntime({
      pluginIdentifier: "plugmatica.customer",
      extensions: [item],
      modules,
    });
    renderPlugin(
      <>
        {fake.extensionApi.renderUi({
          surface: "tabs",
          surfaceKey: "customer.detail.tabs",
          point: "items",
          active: false,
        })}
      </>,
      { pluginIdentifier: "plugmatica.customer", extensions: [item], modules },
    );
    await Promise.resolve();
    expect(modules.requests).toHaveLength(0);
    expect(screen.queryByText("Should not load")).toBeNull();
  });

  it("keeps a healthy contribution visible when another contribution cannot load", async () => {
    const good = uiExtensionFixture({
      id: "good",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 10,
    });
    const missing = uiExtensionFixture({
      id: "missing-module",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 20,
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(good.pluginIdentifier, good.module, {
      render: () => <div>Healthy contribution</div>,
    });
    renderPlugin(<ExtensionPoint />, {
      pluginIdentifier: "plugmatica.customer",
      extensions: [good, missing],
      modules,
    });
    expect(await screen.findByText("Healthy contribution")).toBeTruthy();
    expect(await screen.findByText(/missing-module/)).toBeTruthy();
    expect(await screen.findByText(/plugmatica\.contributor/)).toBeTruthy();
  });

  it("isolates contribution render failures with an identity-rich fallback", async () => {
    const good = uiExtensionFixture({
      id: "healthy",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 10,
    });
    const broken = uiExtensionFixture({
      id: "broken-render",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 20,
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(good.pluginIdentifier, good.module, {
      render: () => <div>Still visible</div>,
    });
    modules.register(broken.pluginIdentifier, broken.module, {
      render: () => {
        throw new Error("render exploded");
      },
    });

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      renderPlugin(<ExtensionPoint />, {
        pluginIdentifier: "plugmatica.customer",
        extensions: [good, broken],
        modules,
      });
      expect(await screen.findByText("Still visible")).toBeTruthy();
      expect(await screen.findByText(/broken-render/)).toBeTruthy();
      expect(await screen.findByText(/render exploded/)).toBeTruthy();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("supports host-level fail-surface policy without exposing it to semantic plugin components", async () => {
    const good = uiExtensionFixture({
      id: "surface-good",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 10,
    });
    const missing = uiExtensionFixture({
      id: "surface-missing",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.tabs",
      point: "items",
      order: 20,
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(good.pluginIdentifier, good.module, {
      render: () => <div>Should be hidden</div>,
    });
    const fake = createFakePluginRuntime({
      pluginIdentifier: "plugmatica.customer",
      extensions: [good, missing],
      modules,
    });
    render(
      <ExtensionHost
        resolver={fake.resolver}
        surface="tabs"
        surfaceKey="customer.detail.tabs"
        point="items"
        failurePolicy="fail-surface"
      />,
    );
    expect(
      await screen.findByText(
        /Extension surface 'tabs:customer\.detail\.tabs:items' failed/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Should be hidden")).toBeNull();
  });

  it("exercises operation hooks, events and providers through the real runtime", async () => {
    const calls = createCallLog();
    const hook = operationHookFixture({
      id: "trim",
      targetPluginIdentifier: "plugmatica.customer",
      key: "customer.detail.form",
      operation: "submit",
      phases: ["before", "after", "finally"],
    });
    const event = eventHandlerFixture({
      id: "saved",
      targetPluginIdentifier: "plugmatica.customer",
      event: "customer.saved",
    });
    const provider = providerFixture({
      id: "display",
      targetPluginIdentifier: "plugmatica.customer",
      provider: "customer.display-name",
    });
    const modules = createInMemoryModuleRegistry();
    modules.register(hook.pluginIdentifier, hook.module, {
      before: ({ payload }: any) => {
        calls.record("before");
        return {
          kind: "continue",
          payload: { ...payload, name: payload.name.trim() },
        };
      },
      after: ({ result }: any) => {
        calls.record("after");
        return `${result}!`;
      },
      finally: () => calls.record("finally"),
    });
    modules.register(event.pluginIdentifier, event.module, {
      handle: () => calls.record("event"),
    });
    modules.register(provider.pluginIdentifier, provider.module, {
      provide: ({ request }: any) => `Customer ${request.id}`,
    });
    const fake = createFakePluginRuntime({
      pluginIdentifier: "plugmatica.customer",
      extensions: [hook, event, provider],
      modules,
    });
    const result = await fake.execution.runOperation({
      surface: "form",
      surfaceKey: "customer.detail.form",
      operation: "submit",
      payload: { name: "  Ada  " },
      execute: (payload) => payload.name,
    });
    expect(result).toEqual({
      status: "completed",
      execution: "owner",
      result: "Ada!",
    });
    await fake.execution.emitEvent({
      event: "customer.saved",
      payload: { id: "1" },
    });
    expect(
      await fake.execution.resolveProviders<{ id: string }, string>({
        provider: "customer.display-name",
        request: { id: "1" },
      }),
    ).toEqual(["Customer 1"]);
    calls.expect("before", "after", "finally", "event");
  });

  it("provides small API and entity mocks", async () => {
    const api = createMockScopedPluginApi({
      handlers: { "GET /ping": () => ({ ok: true }) },
    });
    expect(await api.get("/ping")).toEqual({ ok: true });
    expect(api.requests).toHaveLength(1);
    const entities = createMockEntityApi([{ pid: "1", name: "Ada" }]);
    const one = await entities.get("1");
    const updated = await entities.update("1", {
      expectedRevision: one.revision,
      patch: { name: "Grace" },
    });
    expect(updated.value.name).toBe("Grace");
  });

  it("exposes request options to scoped API handlers and preserves metadata methods", async () => {
    const controller = new AbortController();
    const api = createMockScopedPluginApi({
      handlers: {
        "GET /options": (request) =>
          request.options?.signal === controller.signal ? "ok" : "missing",
      },
    });
    expect(await api.get("/options", { signal: controller.signal })).toBe("ok");
    expect(
      (await api.getWithMeta("/options", { signal: controller.signal })).data,
    ).toBe("ok");
    expect(api.requests[0].options?.signal).toBe(controller.signal);
    expect(api.requests[1].options?.signal).toBe(controller.signal);
  });

  it("honours pre-aborted and in-flight cancellation without resurrecting late mock results", async () => {
    const cancelled = new AbortController();
    const reason = new DOMException("Cancelled by caller", "AbortError");
    cancelled.abort(reason);
    const neverCalled = vi.fn(() => ({ ok: true }));
    const preAborted = createMockScopedPluginApi({
      defaultHandler: neverCalled,
    });
    await expect(
      preAborted.get("/unreachable", { signal: cancelled.signal }),
    ).rejects.toBe(reason);
    expect(neverCalled).not.toHaveBeenCalled();

    let complete!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      complete = resolve;
    });
    const controller = new AbortController();
    const api = createMockScopedPluginApi({
      handlers: { "POST /slow": () => pending },
    });
    const response = api.post(
      "/slow",
      { name: "Ada" },
      { signal: controller.signal },
    );
    controller.abort(reason);
    await expect(response).rejects.toBe(reason);
    complete({ name: "late" });
  });

  it("reacts to router-agnostic plugin route subscriptions", async () => {
    let path = "/customers/first?tab=summary";
    const listeners = new Set<() => void>();
    const navigation = {
      navigate(to: string) {
        path = to;
        for (const listener of listeners) listener();
      },
      currentPath: () => path,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    function RouteValue() {
      const match = usePluginRouteMatch("/customers/:customerPid");
      return <span>{match?.customerPid ?? "missing"}</span>;
    }

    renderPlugin(<RouteValue />, { navigation });
    expect(await screen.findByText("first")).toBeTruthy();
    await act(async () => {
      await navigation.navigate("/customers/second/?tab=details#documents");
    });
    expect(await screen.findByText("second")).toBeTruthy();
  });
});
