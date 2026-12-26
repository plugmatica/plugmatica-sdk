// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import {
  createMockScopedPluginApi,
  renderPlugin,
} from "@plugmatica/plugin-testing";
import CustomerListPage from "../src/CustomerListPage";

afterEach(cleanup);

const envelope = (pid: string, name: string) => ({
  value: { pid, name, email: `${pid}@example.invalid` },
  revision: 1,
  schemaVersion: 1,
});

// The example is also the source of the published frontend-entity scaffold.
// Exercise the public owner-scoped client and real Blocks resource lifecycle,
// rather than checking what the component source happens to look like.
test("loads the current owner's entities with a bounded first-page request", async () => {
  const api = createMockScopedPluginApi({
    handlers: {
      "GET /_entities/customer?limit=50": () => ({
        items: [envelope("customer-a", "Acme Customer")],
        nextCursor: null,
      }),
    },
  });
  renderPlugin(<CustomerListPage />, {
    api,
    pluginIdentifier: "acme.customer",
  });
  expect(await screen.findByText("Acme Customer")).toBeTruthy();
  expect(api.requests).toEqual([
    { method: "GET", path: "/_entities/customer?limit=50", body: undefined },
  ]);
  expect(screen.queryByRole("button", { name: /next/i })).toBeNull();
});

test("navigates using opaque server cursors, then returns to the previous page", async () => {
  const api = createMockScopedPluginApi({
    handlers: {
      "GET /_entities/customer?limit=50": () => ({
        items: [envelope("customer-a", "First Customer")],
        nextCursor: "page/two",
      }),
      "GET /_entities/customer?limit=50&cursor=page%2Ftwo": () => ({
        items: [envelope("customer-b", "Second Customer")],
        nextCursor: null,
      }),
    },
  });
  renderPlugin(<CustomerListPage />, {
    api,
    pluginIdentifier: "acme.customer",
  });
  expect(await screen.findByText("First Customer")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /next/i }));
  expect(await screen.findByText("Second Customer")).toBeTruthy();
  expect(screen.queryByText("First Customer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /previous/i }));
  expect(await screen.findByText("First Customer")).toBeTruthy();
  expect(api.requests.map(({ path }) => path)).toEqual([
    "/_entities/customer?limit=50",
    "/_entities/customer?limit=50&cursor=page%2Ftwo",
    "/_entities/customer?limit=50",
  ]);
});

test("renders the shared empty feedback for an empty server page", async () => {
  const api = createMockScopedPluginApi({
    defaultHandler: () => ({ items: [], nextCursor: null }),
  });
  renderPlugin(<CustomerListPage />, {
    api,
    pluginIdentifier: "acme.customer",
  });
  expect(await screen.findByText("customers.empty")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /next/i })).toBeNull();
});

test("a rejected entity read never prints the transport's private error", async () => {
  const api = createMockScopedPluginApi({
    defaultHandler: () => {
      throw new Error("secret-token-do-not-render");
    },
  });
  renderPlugin(<CustomerListPage />, {
    api,
    pluginIdentifier: "acme.customer",
  });
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.queryByText(/secret-token-do-not-render/)).toBeNull();
});
