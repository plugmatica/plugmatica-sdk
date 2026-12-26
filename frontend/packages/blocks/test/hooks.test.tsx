import * as React from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAsyncResource } from "../src/useAsyncResource";
import { usePluginResource } from "../src/usePluginResource";
import { useCrudEditor } from "../src/useCrudEditor";

const runtime = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("@plugmatica/plugin-sdk", () => {
  return {
    usePluginApi: () => runtime.api,
    usePluginI18n: () => ({ t: (key: string) => key }),
  };
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  runtime.api = {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn().mockResolvedValue([]),
  };
});
afterEach(() => {
  cleanup();
});

describe("resource lifecycle", () => {
  it("keeps rows during a background refresh", async () => {
    const next = deferred<string[]>();
    const load = vi
      .fn()
      .mockResolvedValueOnce(["first"])
      .mockImplementationOnce(() => next.promise);
    const { result } = renderHook(() => useAsyncResource<string[]>(load));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.value).toEqual(["first"]));
    let refresh!: Promise<unknown>;
    act(() => {
      refresh = result.current.refresh();
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.value).toEqual(["first"]);
    await act(async () => {
      next.resolve(["second"]);
      await refresh;
    });
    expect(result.current.value).toEqual(["second"]);
    expect(result.current.loading).toBe(false);
  });
  it("cancels an obsolete loader and refuses an old refresh callback", async () => {
    const oldRead = deferred<string>();
    let oldSignal!: AbortSignal;
    const first = vi.fn((signal: AbortSignal) => {
      oldSignal = signal;
      return oldRead.promise;
    });
    const second = vi.fn(async () => "second");
    const { result, rerender } = renderHook(
      ({ load }) => useAsyncResource(load),
      {
        initialProps: {
          load: first as (signal: AbortSignal) => Promise<string>,
        },
      },
    );
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    const staleRefresh = result.current.refresh;
    const staleSetValue = result.current.setValue;
    rerender({ load: second });
    await waitFor(() => expect(result.current.value).toBe("second"));
    expect(oldSignal.aborted).toBe(true);
    await act(async () => {
      await staleRefresh();
      oldRead.resolve("obsolete");
      staleSetValue("obsolete optimistic value");
    });
    expect(first).toHaveBeenCalledTimes(1);
    expect(result.current.value).toBe("second");
  });
  it("disabling clears previous data and never issues another read", async () => {
    const load = vi.fn(async () => "private data");
    const { result, rerender } = renderHook(
      ({ enabled }) => useAsyncResource(load, { enabled }),
      { initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current.value).toBe("private data"));
    rerender({ enabled: false });
    expect(result.current.value).toBeNull();
    expect(result.current.loading).toBe(false);
    await act(async () => {
      await result.current.refresh();
    });
    expect(load).toHaveBeenCalledTimes(1);
    rerender({ enabled: true });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
  it("scope changes clear data even when keepPreviousData is enabled", async () => {
    const second = deferred<string>();
    const first = async () => "scope one";
    const next = () => second.promise;
    const { result, rerender } = renderHook(
      ({ load, scopeKey }) =>
        useAsyncResource(load, { scopeKey, keepPreviousData: true }),
      {
        initialProps: { load: first, scopeKey: "one" },
      },
    );
    await waitFor(() => expect(result.current.value).toBe("scope one"));
    rerender({ load: next, scopeKey: "two" });
    expect(result.current.value).toBeNull();
    await act(async () => {
      second.resolve("scope two");
    });
    await waitFor(() => expect(result.current.value).toBe("scope two"));
  });
  it("safe refresh records errors while imperative reload rejects", async () => {
    const error = new Error("offline");
    const load = vi.fn(async () => {
      throw error;
    });
    const { result } = renderHook(() => useAsyncResource(load));
    await waitFor(() => expect(result.current.error).toBe(error));
    await act(async () => {
      expect(await result.current.refresh()).toBeUndefined();
    });
    await act(async () => {
      await expect(result.current.reload()).rejects.toBe(error);
    });
    expect(result.current.loading).toBe(false);
  });
  it("StrictMode probe does not send a second read-only POST", async () => {
    const load = vi.fn(async () => "ok");
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    );
    const { result } = renderHook(() => useAsyncResource(load), { wrapper });
    await waitFor(() => expect(result.current.value).toBe("ok"));
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("aborts the in-flight request on unmount", async () => {
    const work = deferred<string>();
    let signal!: AbortSignal;
    const load = (next: AbortSignal) => {
      signal = next;
      return work.promise;
    };
    const { unmount } = renderHook(() => useAsyncResource(load));
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal.aborted).toBe(true);
    work.resolve("late");
  });
});

describe("plugin-scoped reads", () => {
  it.each([null, false, 0])(
    "uses POST for JSON body %j, not truthiness",
    async (body) => {
      renderHook(() => usePluginResource("/search", body));
      await waitFor(() =>
        expect(runtime.api.post).toHaveBeenCalledWith(
          "/search",
          body,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        ),
      );
      expect(runtime.api.get).not.toHaveBeenCalled();
    },
  );
  it("uses GET without a body and does not refetch equal JSON content", async () => {
    const { rerender } = renderHook(
      ({ body }: { body?: unknown }) => usePluginResource("/rows", body),
      { initialProps: { body: undefined } as { body?: unknown } },
    );
    await waitFor(() => expect(runtime.api.get).toHaveBeenCalledTimes(1));
    rerender({ body: { filter: "active" } });
    await waitFor(() => expect(runtime.api.post).toHaveBeenCalledTimes(1));
    rerender({ body: { filter: "active" } });
    await act(async () => {});
    expect(runtime.api.post).toHaveBeenCalledTimes(1);
  });
  it("changes loader identity when the scoped API changes", async () => {
    runtime.api.get.mockResolvedValue("tenant one");
    const { result, rerender } = renderHook(() =>
      usePluginResource<string>("/rows"),
    );
    await waitFor(() => expect(result.current.value).toBe("tenant one"));
    runtime.api = {
      get: vi.fn().mockResolvedValue("tenant two"),
      post: vi.fn(),
    };
    rerender();
    await waitFor(() => expect(result.current.value).toBe("tenant two"));
  });
});

describe("CRUD editor", () => {
  it("blocks duplicate saves and closing/replacing the record until a save finishes", async () => {
    const write = deferred<string>();
    const create = vi.fn(() => write.promise);
    const update = vi.fn(async () => "updated");
    const { result } = renderHook(() =>
      useCrudEditor<{ id: string }, string, string>({ create, update }),
    );
    act(() => {
      result.current.openCreate();
    });
    let saved!: ReturnType<typeof result.current.submit>;
    act(() => {
      saved = result.current.submit("value");
    });
    expect(result.current.pending).toBe(true);
    expect(result.current.close()).toBe(false);
    expect(result.current.openEdit({ id: "other" })).toBe(false);
    await act(async () => {
      expect(await result.current.submit("duplicate")).toEqual({
        status: "busy",
      });
    });
    await act(async () => {
      write.resolve("created");
      await saved;
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(result.current.state.mode).toBe("closed");
  });
  it("preserves failed edit selection and uses its revision in the local update handler", async () => {
    const record = { id: "a", revision: 7 };
    const error = new Error("conflict");
    const update = vi
      .fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce("saved");
    const { result } = renderHook(() =>
      useCrudEditor<typeof record, string, string>({
        create: async () => "created",
        update,
      }),
    );
    act(() => {
      result.current.openEdit(record);
    });
    await act(async () => {
      await result.current.submit("draft");
    });
    expect(result.current.state).toEqual({ mode: "edit", record });
    expect(result.current.error).toBe(error);
    expect(update).toHaveBeenCalledWith(record, "draft");
    await act(async () => {
      await result.current.submit("fixed");
    });
    expect(result.current.state.mode).toBe("closed");
  });
  it("a closed or create-only editor cannot accidentally update", async () => {
    const create = vi.fn(async () => "created");
    const { result } = renderHook(() =>
      useCrudEditor<{ id: string }, string, string>({ create }),
    );
    expect(result.current.openEdit({ id: "a" })).toBe(false);
    await expect(result.current.submit("closed")).resolves.toEqual({
      status: "closed",
    });
    expect(create).not.toHaveBeenCalled();
  });
});
