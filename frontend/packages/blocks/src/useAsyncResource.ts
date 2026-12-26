import * as React from "react";
import { LatestRequest, type RequestResult } from "./internal/async";

/** A loader must be stable (normally useCallback); it receives cancellation. */
export type ResourceLoader<T> = (signal: AbortSignal) => T | Promise<T>;

/** Lightweight, uncached resource options. */
export interface ResourceOptions {
  /** Disabled resources do not request and expose no previous data. */
  enabled?: boolean;
  /** Opt in to retaining data across changes of loader/query identity. */
  keepPreviousData?: boolean;
  /** A changed ownership/session boundary always clears previous data. */
  scopeKey?: unknown;
}

/** Common result contract consumed by the feedback and table blocks. */
export interface ResourceState<T> {
  value: T | null;
  error: Error | null;
  /** True for initial loading and background refresh. */
  loading: boolean;
  /** Safe for event handlers: failures populate error, not unhandled rejections. */
  refresh(): Promise<T | undefined>;
  /** Imperative variant: rejects on failure, cancellation, or disabled state. */
  reload(): Promise<T>;
  setValue: React.Dispatch<React.SetStateAction<T | null>>;
}

type Snapshot<T> = {
  scopeKey: unknown;
  load: ResourceLoader<T>;
  value: T | null;
  error: Error | null;
  loading: boolean;
};

/**
 * Uncached resource lifecycle shared by REST and typed-client adapters.
 * Refresh retains current rows. A changed loader clears them unless opted in;
 * disabling always clears them, including on the render before effect cleanup.
 * Use plugin-query instead when caching/invalidation is required.
 */
export function useAsyncResource<T>(
  load: ResourceLoader<T>,
  { enabled = true, keepPreviousData = false, scopeKey }: ResourceOptions = {},
): ResourceState<T> {
  const [runner] = React.useState(() => new LatestRequest());
  const mounted = React.useRef(false);
  const live = React.useRef({ load, enabled, scopeKey });
  const [snapshot, setSnapshot] = React.useState<Snapshot<T>>(() => ({
    scopeKey,
    load,
    value: null,
    error: null,
    loading: enabled,
  }));

  const execute = React.useCallback(async (): Promise<RequestResult<T>> => {
    if (
      !enabled ||
      !mounted.current ||
      !live.current.enabled ||
      live.current.load !== load ||
      live.current.scopeKey !== scopeKey
    )
      return { status: "cancelled" };
    setSnapshot((previous) => ({
      scopeKey,
      load,
      value:
        previous.scopeKey === scopeKey &&
        (keepPreviousData || previous.load === load)
          ? previous.value
          : null,
      error: null,
      loading: true,
    }));
    return runner.run(load, (result) => {
      if (!mounted.current) return;
      setSnapshot((previous) => ({
        scopeKey,
        load,
        value: result.status === "success" ? result.value : previous.value,
        error: result.status === "error" ? result.error : null,
        loading: false,
      }));
    });
  }, [enabled, keepPreviousData, load, runner, scopeKey]);

  const refresh = React.useCallback(async () => {
    const result = await execute();
    return result.status === "success" ? result.value : undefined;
  }, [execute]);

  const reload = React.useCallback(async () => {
    const result = await execute();
    if (result.status === "error") throw result.error;
    if (result.status === "cancelled") {
      throw new DOMException(
        "Resource request cancelled or disabled",
        "AbortError",
      );
    }
    return result.value;
  }, [execute]);

  React.useEffect(() => {
    mounted.current = true;
    live.current = { load, enabled, scopeKey };
    if (enabled) {
      void refresh();
    } else {
      runner.cancel();
      setSnapshot({ scopeKey, load, value: null, error: null, loading: false });
    }
    return () => {
      mounted.current = false;
      runner.cancel();
    };
  }, [enabled, load, refresh, runner, scopeKey]);

  const setValue = React.useCallback<
    React.Dispatch<React.SetStateAction<T | null>>
  >(
    (update) => {
      if (
        !mounted.current ||
        !live.current.enabled ||
        live.current.load !== load ||
        live.current.scopeKey !== scopeKey
      )
        return;
      setSnapshot((previous) => ({
        ...previous,
        scopeKey,
        load,
        value:
          typeof update === "function"
            ? (update as (current: T | null) => T | null)(
                previous.load === load && previous.scopeKey === scopeKey
                  ? previous.value
                  : null,
              )
            : update,
      }));
    },
    [load, scopeKey],
  );

  const sameScope = snapshot.scopeKey === scopeKey;
  const sameResource = sameScope && snapshot.load === load;
  return {
    value:
      enabled && sameScope && (sameResource || keepPreviousData)
        ? snapshot.value
        : null,
    error: enabled && sameResource ? snapshot.error : null,
    loading: enabled && (!sameResource || snapshot.loading),
    refresh,
    reload,
    setValue,
  };
}
