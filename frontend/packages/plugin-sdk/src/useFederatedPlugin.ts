import { getInstance } from "@module-federation/enhanced/runtime";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { FederatedRemoteRegistry } from "./FederatedRemoteRegistry";
import { FederatedModuleCache } from "./FederatedModuleCache";
import { FederatedPluginLifecycle } from "./FederatedPluginLifecycle";
import type { FederatedPlugin } from "./types";

const federatedModuleCache = new FederatedModuleCache();
const federatedPluginCache = new Map<string, FederatedPlugin>();
const remoteRegistry = new FederatedRemoteRegistry();
const federatedPluginLifecycle = new FederatedPluginLifecycle();
const devCacheBustToken =
  typeof window !== "undefined" ? String(Date.now()) : "0";

function asError(value: unknown) {
  return value instanceof Error ? value : new Error(String(value));
}

function shouldBustFederationCache() {
  return (
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1")
  );
}

function defaultRemoteUrl(identifier: string) {
  const query = new URLSearchParams();
  if (shouldBustFederationCache()) query.set("t", devCacheBustToken);
  const q = query.toString();
  return `/api/plugins/${encodeURIComponent(identifier)}/assets/remoteEntry.js${q ? `?${q}` : ""}`;
}

function defaultRemoteName(identifier: string) {
  return identifier.replace(/[^a-zA-Z0-9_]/g, "_");
}

function normalizeExpose(module: string) {
  const value = module.trim().replace(/^\.\//, "");
  if (
    !value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.split("/").some((v) => !v || v === "." || v === "..")
  )
    throw new Error(`Invalid federated module '${module}'.`);
  return value;
}

function resolveFederatedRequest(
  identifier: string,
  module: string,
  remoteUrl?: string,
  remoteName?: string,
) {
  const expose = normalizeExpose(module?.trim() || "./plugin");
  const entry = remoteUrl?.trim() || defaultRemoteUrl(identifier);
  const producerName = remoteName?.trim() || defaultRemoteName(identifier);
  const cacheKey = [identifier, producerName, expose, entry].join("::");
  return { expose, entry, producerName, cacheKey };
}

function federationRuntime() {
  const runtime = getInstance();
  if (!runtime)
    throw new Error("No Module Federation runtime instance exists.");
  return runtime;
}

function adapter() {
  const runtime = federationRuntime();
  return {
    register(
      value: { name: string; entry: string; producerName: string },
      force: boolean,
    ) {
      runtime.registerRemotes(
        [
          {
            name: value.name,
            entry: value.entry,
            type: "module",
            entryGlobalName: value.producerName,
          },
        ],
        { force },
      );
    },
    unregister(name: string) {
      const r = runtime as unknown as { removeRemote?: (name: string) => void };
      r.removeRemote?.(name);
    },
  };
}

function pickPluginExport(value: unknown): FederatedPlugin | null {
  if (typeof value === "function") return value as FederatedPlugin;
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.plugin === "function") return r.plugin as FederatedPlugin;
  if (typeof r.default === "function") return r.default as FederatedPlugin;
  if (r.default && typeof r.default === "object") {
    const n = r.default as Record<string, unknown>;
    if (typeof n.plugin === "function") return n.plugin as FederatedPlugin;
    if (typeof n.default === "function") return n.default as FederatedPlugin;
  }
  return null;
}

/**
 * Load one exposed module from a federated plugin with cache and remote-registration handling.
 *
 * @param identifier Plugin identifier.
 * @param module Module Federation expose name.
 * @param remoteUrl Optional explicit remote entry URL.
 * @param remoteName Optional explicit Module Federation remote name.
 * @returns Loaded exposed module value.
 */
export async function loadFederatedModule(
  identifier: string,
  module: string,
  remoteUrl?: string,
  remoteName?: string,
): Promise<unknown> {
  const { expose, entry, producerName, cacheKey } = resolveFederatedRequest(
    identifier,
    module,
    remoteUrl,
    remoteName,
  );
  return federatedModuleCache.load(cacheKey, async () => {
    const runtime = federationRuntime();
    const remote = remoteRegistry.ensure(adapter(), {
      pluginIdentifier: identifier,
      producerName,
      entry,
    });
    if (remote.replaced) {
      // Evict *both* resolved and in-flight entries from the prior remote.
      // A stale completion must never repopulate the cache after upgrading.
      federatedModuleCache.invalidateWhere(
        (key) => key.startsWith(`${identifier}::`) && key !== cacheKey,
      );
      for (const key of [...federatedPluginCache.keys()]) {
        if (key.startsWith(`${identifier}::`) && key !== cacheKey) {
          federatedPluginCache.delete(key);
        }
      }
      // Other mounted exposes for the replaced remote must not retain the old
      // component even if their own URL props have not changed yet.
      federatedPluginLifecycle.invalidate(identifier);
    }
    const result = await runtime.loadRemote(
      `${remote.registration.registrationName}/${expose}`,
    );
    if (result == null)
      throw new Error(
        `Federated module '${identifier}/${expose}' resolved to an empty value.`,
      );
    return result;
  });
}

/**
 * Loads and validates a federated page/component ahead of a route commit.
 * Resolved React exports are cached separately from the raw federation result
 * so a prepared navigation can render the destination synchronously without a
 * one-frame loading fallback.
 */
/**
 * @param identifier Plugin identifier.
 * @param module Module Federation expose name.
 * @param remoteUrl Optional explicit remote entry URL.
 * @param remoteName Optional explicit Module Federation remote name.
 * @returns Validated federated React plugin component.
 */
export async function preloadFederatedPlugin(
  identifier: string,
  module = "./plugin",
  remoteUrl?: string,
  remoteName?: string,
): Promise<FederatedPlugin> {
  const { cacheKey } = resolveFederatedRequest(
    identifier,
    module,
    remoteUrl,
    remoteName,
  );
  const cached = federatedPluginCache.get(cacheKey);
  if (cached) return cached;

  const resolved = await loadFederatedModule(
    identifier,
    module,
    remoteUrl,
    remoteName,
  );
  const plugin = pickPluginExport(resolved);
  if (!plugin) {
    throw new Error(
      `Plugin '${identifier}' module '${module}' did not export a React plugin component.`,
    );
  }
  // A remote can be uninstalled or replaced while the await is in flight.
  // The original caller receives its result, but a stale completion must not
  // resurrect a retired plugin in the prepared-component cache.
  if (federatedModuleCache.isCurrentResolved(cacheKey, resolved)) {
    federatedPluginCache.set(cacheKey, plugin);
  }
  return plugin;
}

/**
 * Invalidate cached modules and remote registrations for one plugin identifier.
 *
 * @param identifier Plugin identifier.
 */
export function invalidateFederatedPluginModules(identifier: string): void {
  federatedModuleCache.invalidateWhere((key) =>
    key.startsWith(`${identifier}::`),
  );
  for (const key of [...federatedPluginCache.keys()]) {
    if (key.startsWith(`${identifier}::`)) federatedPluginCache.delete(key);
  }
  try {
    remoteRegistry.invalidatePlugin(adapter(), identifier);
  } catch {}
  // Notify already-mounted plugin routes, including same-URL reinstalls.
  federatedPluginLifecycle.invalidate(identifier);
}

/**
 * Clear all cached federated modules and remote registrations.
 */
export function resetFederatedModuleCache(): void {
  federatedModuleCache.clear();
  federatedPluginCache.clear();
  try {
    remoteRegistry.reset(adapter());
  } catch {}
  federatedPluginLifecycle.reset();
}

/**
 * Return the current federated module-cache entry count.
 *
 * @returns Current module-cache statistics.
 */
export function getFederatedModuleCacheStats() {
  const stats = federatedModuleCache.stats;
  return { entries: stats.resolvedEntries + stats.inFlightEntries };
}

/**
 * Return current module-cache and federated-remote registration statistics.
 *
 * @returns Current federation cache/registry statistics.
 */
export function getFederatedRuntimeStats() {
  return {
    moduleCache: getFederatedModuleCacheStats(),
    remoteRegistry: remoteRegistry.stats,
  };
}

type FederatedPluginState = {
  key: string;
  plugin: FederatedPlugin | null;
  error: Error | null;
  loading: boolean;
};

/**
 * React hook that loads a federated plugin component and exposes loading/error state.
 *
 * @param identifier Plugin identifier.
 * @param module Module Federation expose name.
 * @param remoteUrl Optional explicit remote entry URL.
 * @param remoteName Optional explicit Module Federation remote name.
 * @returns Loading/error/plugin state for the requested federated module.
 */
export function useFederatedPlugin(
  identifier: string,
  module = "./plugin",
  remoteUrl?: string,
  remoteName?: string,
) {
  const { cacheKey } = resolveFederatedRequest(
    identifier,
    module,
    remoteUrl,
    remoteName,
  );
  // A module can be removed/replaced without changing the route's key or
  // remote URL (for example, local development refresh or same-URL reinstall).
  // Subscribe to lifecycle invalidation so mounted pages stop rendering stale
  // components immediately and can retry the current installed generation.
  const subscribe = useCallback(
    (notify: () => void) =>
      federatedPluginLifecycle.subscribe(identifier, notify),
    [identifier],
  );
  const getRevision = useCallback(
    () => federatedPluginLifecycle.revision(identifier),
    [identifier],
  );
  const revision = useSyncExternalStore(subscribe, getRevision, getRevision);
  const requestKey = `${cacheKey}::generation:${revision}`;
  const cachedPlugin = federatedPluginCache.get(cacheKey) ?? null;
  const [state, setState] = useState<FederatedPluginState>(() => ({
    key: requestKey,
    plugin: cachedPlugin,
    error: null,
    loading: !cachedPlugin,
  }));

  useEffect(() => {
    let cancelled = false;
    const cached = federatedPluginCache.get(cacheKey) ?? null;

    if (cached) {
      setState({
        key: requestKey,
        plugin: cached,
        error: null,
        loading: false,
      });
      return () => {
        cancelled = true;
      };
    }

    setState({ key: requestKey, plugin: null, error: null, loading: true });
    void preloadFederatedPlugin(identifier, module, remoteUrl, remoteName)
      .then((plugin) => {
        if (
          !cancelled &&
          federatedPluginLifecycle.revision(identifier) === revision &&
          federatedPluginCache.get(cacheKey) === plugin
        ) {
          setState({ key: requestKey, plugin, error: null, loading: false });
        }
      })
      .catch((error) => {
        if (
          !cancelled &&
          federatedPluginLifecycle.revision(identifier) === revision
        ) {
          setState({
            key: requestKey,
            plugin: null,
            error: asError(error),
            loading: false,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    cacheKey,
    identifier,
    module,
    remoteName,
    remoteUrl,
    requestKey,
    revision,
  ]);

  // A prop change happens one render before the effect above can update state.
  // Never expose the previous page under the new plugin runtime context. When
  // the destination was preloaded, use its cached component synchronously;
  // otherwise report loading until the new request owns the state object.
  if (state.key !== requestKey) {
    return {
      plugin: cachedPlugin,
      error: null,
      loading: !cachedPlugin,
      revision,
    };
  }

  return {
    plugin: state.plugin,
    error: state.error,
    loading: state.loading,
    revision,
  };
}
