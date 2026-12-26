// @vitest-environment jsdom
import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, test } from "vitest";
import { cleanup } from "@testing-library/react";
afterEach(cleanup);
import {
  createPluginRuntime,
  PluginRuntimeProvider,
  usePluginCurrentPath,
  type PluginNavigationApi,
  type PluginRenderContext,
} from "./index";

type StatefulNavigation = PluginNavigationApi & {
  path: string;
  listeners: Set<() => void>;
};

const runtimeWithNavigation = (navigation: PluginNavigationApi) =>
  createPluginRuntime({
    plugin: { identifier: "plugmatica.route-test", version: "1.0.0" },
    navigation,
    // The route hook doesn't request session or translation services.
    session: {} as PluginRenderContext["session"],
    i18n: {} as PluginRenderContext["i18n"],
  });

function RouteValue() {
  const path = usePluginCurrentPath();
  return <output data-testid="host-route">{path}</output>;
}

describe("canonical SDK host route subscription", () => {
  it("calls subscription and snapshot methods with their host receiver and unsubscribes", () => {
    const navigation: StatefulNavigation = {
      path: "/first?edit=1",
      listeners: new Set(),
      navigate() {},
      currentPath() {
        return this.path;
      },
      subscribe(listener) {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      },
    };
    const runtime = runtimeWithNavigation(navigation);
    const view = render(
      <PluginRuntimeProvider value={runtime}>
        <RouteValue />
      </PluginRuntimeProvider>,
    );
    expect(screen.getByTestId("host-route").textContent).toBe("/first?edit=1");
    expect(navigation.listeners.size).toBe(1);
    act(() => {
      navigation.path = "/second#tab";
      navigation.listeners.forEach((listener) => listener());
    });
    expect(screen.getByTestId("host-route").textContent).toBe("/second#tab");
    view.unmount();
    expect(navigation.listeners.size).toBe(0);
  });

  it("supports a host without subscriptions and observes a replaced navigation owner", () => {
    const first = {
      path: "/embedded/one",
      navigate() {},
      currentPath() {
        return this.path;
      },
    };
    const second = {
      path: "/embedded/two",
      navigate() {},
      currentPath() {
        return this.path;
      },
    };
    const view = render(
      <PluginRuntimeProvider value={runtimeWithNavigation(first)}>
        <RouteValue />
      </PluginRuntimeProvider>,
    );
    expect(screen.getByTestId("host-route").textContent).toBe("/embedded/one");
    view.rerender(
      <PluginRuntimeProvider value={runtimeWithNavigation(second)}>
        <RouteValue />
      </PluginRuntimeProvider>,
    );
    expect(screen.getByTestId("host-route").textContent).toBe("/embedded/two");
  });
});

import assert from "node:assert/strict";

import { matchPluginRoute, normalizePluginPath } from "./routes";

test("routes runtime and contract behavior", async () => {
  assert.deepEqual(
    matchPluginRoute(
      "/customers/:customerPid",
      "/customers/cust%201?tab=contacts#top",
    ),
    { customerPid: "cust 1" },
  );
  assert.deepEqual(
    matchPluginRoute("customers/:customerPid/", "/customers/42/"),
    { customerPid: "42" },
  );
  assert.deepEqual(matchPluginRoute("/files/:rest*", "/files/a/b%20c"), {
    rest: "a/b c",
  });
  assert.deepEqual(matchPluginRoute("/customers/:tab?", "/customers"), {});
  assert.equal(matchPluginRoute("/customers/:customerPid", "/orders/42"), null);
  assert.equal(normalizePluginPath("customers/42/?tab=x#top"), "/customers/42");
  for (const [pattern, path, value] of [
    ["/records/:__proto__", "/records/cus-1", "cus-1"],
    ["/documents/:__proto__*", "/documents/a/b", "a/b"],
  ] as const) {
    const match = matchPluginRoute(pattern, path);
    if (!match)
      throw new Error(`Expected route '${pattern}' to match '${path}'.`);
    assert.equal(Object.hasOwn(match, "__proto__"), true);
    assert.equal(match["__proto__"], value);
    assert.equal(Object.getPrototypeOf(match), Object.prototype);
  }
  assert.throws(
    () => matchPluginRoute("/customers/:customerPid", "/customers/%E0%A4%A"),
    /Invalid percent-encoding/,
  );
});
