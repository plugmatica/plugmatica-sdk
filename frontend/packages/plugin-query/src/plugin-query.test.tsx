// @vitest-environment jsdom
import {
  createPluginRuntime,
  PluginRuntimeProvider,
  type PluginApiClient,
  type PluginApiRequestOptions,
  type PluginRenderContext,
} from "@plugmatica/plugin-sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import {
  entityReferenceSearchDefaults,
  pluginEntityQueryKeys,
  pluginQueryKey,
  useDependencyEntityGetQuery,
  useOwnerEntityReferenceSearchQuery,
  usePluginMutation,
  usePluginQuery,
} from "./index";

const session: PluginRenderContext["session"] = {
  actor: { pid: "actor", kind: "user", displayName: "Test" },
  user: {
    pid: "user",
    email: "test@example.invalid",
    name: "Test",
    locale: "en",
    avatarPath: null,
    status: "active",
  },
  guest: null,
};

function wrapper(
  pluginIdentifier: string,
  api: PluginApiClient,
  client: QueryClient,
  children: React.ReactNode,
) {
  const context: PluginRenderContext = {
    plugin: { identifier: pluginIdentifier, version: "1.0.0" },
    api,
    i18n: mockI18n(pluginIdentifier),
    session,
  };
  return (
    <QueryClientProvider client={client}>
      <PluginRuntimeProvider value={createPluginRuntime(context)}>
        {children}
      </PluginRuntimeProvider>
    </QueryClientProvider>
  );
}

function mockI18n(namespace: string): PluginRenderContext["i18n"] {
  return {
    locale: "en",
    defaultLocale: "en",
    namespace,
    revision: 0,
    t: (reference) => reference,
    format: {
      date: (value) => String(value),
      dateTime: (value) => String(value),
      number: (value) => String(value),
      currency: (value, currency) => `${currency} ${value}`,
      percent: (value) => `${value * 100}%`,
      bytes: (value) => `${value} B`,
      relativeTime: (value) => String(value),
      list: (values) => values.join(", "),
    },
    formatDate: (value) => String(value),
    formatNumber: (value) => String(value),
    formatCurrency: (value, currency) => `${currency} ${value}`,
    currencyName: (currency) => currency,
    ensureReady: async () => undefined,
    isReady: () => true,
    subscribe: () => () => undefined,
  };
}

function mockApi(
  handler: (
    method: string,
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ) => Promise<unknown>,
): PluginApiClient {
  const call = <T,>(
    method: string,
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ) => handler(method, path, body, options) as Promise<T>;
  const meta = async <T,>(
    method: string,
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ) => ({
    data: await call<T>(method, path, body, options),
    status: 200,
    statusText: "OK",
    headers: {},
    requestId: null,
    invocationId: null,
  });
  return {
    get: <T,>(path: string, options?: PluginApiRequestOptions) =>
      call<T>("GET", path, undefined, options),
    getBlob: (path, options) => call<Blob>("GET", path, undefined, options),
    getTransferBlob: (path, options) =>
      call<Blob>("GET_TRANSFER", path, undefined, options),
    uploadTransfer: <T,>(
      path: string,
      body: Blob,
      options?: PluginApiRequestOptions,
    ) => call<T>("PUT_TRANSFER", path, body, options),
    getArrayBuffer: (path, options) =>
      call<ArrayBuffer>("GET", path, undefined, options),
    post: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => call<T>("POST", path, body, options),
    put: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => call<T>("PUT", path, body, options),
    patch: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => call<T>("PATCH", path, body, options),
    delete: <T,>(path: string, options?: PluginApiRequestOptions) =>
      call<T>("DELETE", path, undefined, options),
    getWithMeta: <T,>(path: string, options?: PluginApiRequestOptions) =>
      meta<T>("GET", path, undefined, options),
    postWithMeta: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => meta<T>("POST", path, body, options),
    putWithMeta: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => meta<T>("PUT", path, body, options),
    patchWithMeta: <T,>(
      path: string,
      body?: unknown,
      options?: PluginApiRequestOptions,
    ) => meta<T>("PATCH", path, body, options),
    deleteWithMeta: <T,>(path: string, options?: PluginApiRequestOptions) =>
      meta<T>("DELETE", path, undefined, options),
  };
}

function queryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

describe("@plugmatica/plugin-query", () => {
  it("builds canonical many-reference keys for equivalent PID sets", () => {
    const pids = [" b ", "a", "a", "", "  "];
    expect(
      pluginEntityQueryKeys.ownerReferenceMany("contact", "customer", pids),
    ).toEqual(
      pluginEntityQueryKeys.ownerReferenceMany("contact", "customer", [
        "a",
        "b",
      ]),
    );
    expect(pids).toEqual([" b ", "a", "a", "", "  "]);
    expect(
      pluginEntityQueryKeys.ownerReferenceMany("contact", "customer", ["a"]),
    ).not.toEqual(
      pluginEntityQueryKeys.ownerReferenceMany("contact", "customer", [
        "a",
        "b",
      ]),
    );
  });

  it("scopes identical local keys by plugin identity", async () => {
    const client = queryClient();
    const api = mockApi(async () => ({}));

    function Value({ value }: { value: string }) {
      const result = usePluginQuery({ key: "same", query: async () => value });
      return <span>{result.data}</span>;
    }

    render(
      <>
        {wrapper("plugin.a", api, client, <Value value="A" />)}
        {wrapper("plugin.b", api, client, <Value value="B" />)}
      </>,
    );

    expect(await screen.findByText("A")).toBeTruthy();
    expect(await screen.findByText("B")).toBeTruthy();
    expect(client.getQueryData(pluginQueryKey("plugin.a", "same"))).toBe("A");
    expect(client.getQueryData(pluginQueryKey("plugin.b", "same"))).toBe("B");
  });

  it("propagates query cancellation to the scoped API AbortSignal", async () => {
    const client = queryClient();
    let observedSignal: AbortSignal | undefined;

    const get: PluginApiClient["get"] = <T,>(
      _path: string,
      options?: PluginApiRequestOptions,
    ): Promise<T> => {
      observedSignal = options?.signal ?? undefined;

      return new Promise<T>((_resolve, reject) => {
        options?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    };

    const api: PluginApiClient = {
      ...mockApi(async () => ({})),
      get,
    };

    function Slow() {
      usePluginQuery({
        key: "slow",
        query: ({ api: scopedApi, signal }) =>
          scopedApi.get("/slow", { signal }),
      });

      return null;
    }

    const rendered = render(wrapper("plugin.abort", api, client, <Slow />));

    await waitFor(() => expect(observedSignal).toBeDefined());

    rendered.unmount();

    expect(observedSignal?.aborted).toBe(true);
  });

  it("invalidates only explicitly requested plugin-scoped keys", async () => {
    const client = queryClient();
    const api = mockApi(async () => ({ ok: true }));
    const intended = pluginQueryKey("plugin.mutation", ["customers"]);
    const untouched = pluginQueryKey("plugin.mutation", ["orders"]);
    client.setQueryData(intended, ["Ada"]);
    client.setQueryData(untouched, ["Order"]);

    function Mutation() {
      const mutation = usePluginMutation<{ saved: boolean }, void>({
        mutation: async () => ({ saved: true }),
        invalidate: { key: ["customers"], exact: true },
      });
      return <button onClick={() => mutation.mutate(undefined)}>Save</button>;
    }

    render(wrapper("plugin.mutation", api, client, <Mutation />));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.getQueryState(intended)?.isInvalidated).toBe(true),
    );
    expect(client.getQueryState(untouched)?.isInvalidated).not.toBe(true);
  });

  it("deduplicates identical dependency entity reads through the shared QueryClient", async () => {
    const client = queryClient();
    const requests: string[] = [];
    const api = mockApi(async (method, path) => {
      requests.push(`${method} ${path}`);
      if (path === "/_dependencies/plugmatica.customer/entities/customer/42") {
        return {
          value: { name: "Ada" },
          revision: 1,
          schemaVersion: 1,
        };
      }
      throw new Error(`Unexpected request ${method} ${path}`);
    });

    function Customer() {
      const result = useDependencyEntityGetQuery<{ name: string }>(
        "plugmatica.customer",
        "customer",
        "42",
      );
      return <span>{result.data?.value.name}</span>;
    }

    render(
      wrapper(
        "plugin.consumer",
        api,
        client,
        <>
          <Customer />
          <Customer />
        </>,
      ),
    );
    expect(await screen.findAllByText("Ada")).toHaveLength(2);
    expect(requests).toEqual([
      "GET /_dependencies/plugmatica.customer/entities/customer/42",
    ]);
  });
  it("gates and debounces owner EntityRef searches with shared defaults", async () => {
    vi.useFakeTimers();
    try {
      const client = queryClient();
      const requests: string[] = [];
      const api = mockApi(async (method, path) => {
        requests.push(`${method} ${path}`);
        return {
          items: [],
          nextCursor: null,
          displayField: "name",
          searchFields: ["name"],
        };
      });

      function ReferenceSearch({ text }: { text: string }) {
        useOwnerEntityReferenceSearchQuery("contact", "customer", { text });
        return null;
      }

      const rendered = render(
        wrapper("plugin.references", api, client, <ReferenceSearch text="" />),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          entityReferenceSearchDefaults.debounceMs + 1,
        );
      });
      expect(requests).toEqual([]);

      rendered.rerender(
        wrapper("plugin.references", api, client, <ReferenceSearch text="n" />),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          entityReferenceSearchDefaults.debounceMs + 1,
        );
      });
      expect(requests).toEqual([]);

      rendered.rerender(
        wrapper(
          "plugin.references",
          api,
          client,
          <ReferenceSearch text="no" />,
        ),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          entityReferenceSearchDefaults.debounceMs - 1,
        );
      });
      expect(requests).toEqual([]);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
        await Promise.resolve();
      });
      expect(requests).toEqual([
        "GET /_entities/contact/_references/customer?q=no&limit=20",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
