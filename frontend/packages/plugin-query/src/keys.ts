import type { QueryKey } from "@tanstack/react-query";

/**
 * Query key supplied by plugin code before Plugmatica adds plugin identity.
 *
 * A string is treated as a single local key segment; a TanStack `QueryKey`
 * can be used for structured keys such as `["customers", filters]`.
 */
export type PluginLocalQueryKey = string | QueryKey;

/** Root segment used by every query key created by `@plugmatica/plugin-query`. */
export const PLUGMATICA_QUERY_ROOT = "plugmatica-plugin" as const;

/**
 * Build the root query key for one plugin.
 *
 * @param pluginIdentifier Stable Plugmatica plugin identifier.
 * @returns Query-key prefix containing the package root and plugin identity.
 * @throws When `pluginIdentifier` is empty or whitespace.
 */
export function pluginQueryRoot(pluginIdentifier: string) {
  const plugin = pluginIdentifier.trim();
  if (!plugin)
    throw new Error("Plugmatica query keys require a plugin identifier.");
  return [PLUGMATICA_QUERY_ROOT, plugin] as const;
}

/**
 * Prefix a plugin-local query key with plugin identity so independently
 * developed plugins cannot collide in a shared TanStack Query client.
 *
 * @param pluginIdentifier Stable Plugmatica plugin identifier.
 * @param key Plugin-local query key.
 * @returns A TanStack Query key scoped to the plugin.
 *
 * @example
 * ```ts
 * pluginQueryKey("acme.orders", ["orders", { status: "open" }]);
 * // ["plugmatica-plugin", "acme.orders", "orders", { status: "open" }]
 * ```
 */
export function pluginQueryKey(
  pluginIdentifier: string,
  key: PluginLocalQueryKey,
): QueryKey {
  const local = typeof key === "string" ? [key] : [...key];
  return [...pluginQueryRoot(pluginIdentifier), ...local];
}

/**
 * Stable plugin-local query-key builders for Plugmatica object resources.
 *
 * Pass these local keys to `usePluginQuery` or mutation invalidation. The
 * hooks add the current plugin identifier automatically.
 *
 * @example
 * ```ts
 * const key = pluginEntityQueryKeys.ownerGet("customer", customerPid);
 * ```
 */
export const pluginEntityQueryKeys = {
  /**
   * Build the local key for listing an entity owned by the current plugin.
   *
   * @param entity Entity resource name.
   * @param options List/filter options that affect the result set.
   * @returns Stable local owner-entity list key.
   */
  ownerList(entity: string, options?: unknown) {
    return ["entity", "owner", entity, "list", options ?? null] as const;
  },
  /**
   * Build the local key for one entity owned by the current plugin.
   *
   * @param entity Entity resource name.
   * @param pid Persistent entity identifier.
   * @returns Stable local owner-entity get key.
   */
  ownerGet(entity: string, pid: string) {
    return ["entity", "owner", entity, "get", pid] as const;
  },
  /** Build the local key for searching one EntityRef field owned by the current plugin. */
  ownerReferenceSearch(entity: string, field: string, options?: unknown) {
    return [
      "entity",
      "owner",
      entity,
      "reference",
      field,
      "search",
      options ?? null,
    ] as const;
  },
  /** Build the local key for resolving one EntityRef PID through an owned field. */
  ownerReferenceGet(entity: string, field: string, pid: string) {
    return ["entity", "owner", entity, "reference", field, "get", pid] as const;
  },
  /** Build the local key for resolving a bounded set of EntityRef PIDs. */
  ownerReferenceMany(entity: string, field: string, pids: readonly string[]) {
    return [
      "entity",
      "owner",
      entity,
      "reference",
      field,
      "many",
      // A reference-many query represents a set, not a caller's input order.
      // Match the canonical IDs used by useOwnerEntityReferenceManyQuery so
      // independently constructed invalidation keys target the same cache.
      [...new Set(pids.map((pid) => pid.trim()).filter(Boolean))].sort(),
    ] as const;
  },
  /**
   * Build the local key for listing an entity exposed by a declared plugin dependency.
   *
   * @param dependencyPlugin Identifier of the dependency plugin.
   * @param entity Entity resource name exposed by that dependency.
   * @param options List/filter options that affect the result set.
   * @returns Stable local dependency-entity list key.
   */
  dependencyList(dependencyPlugin: string, entity: string, options?: unknown) {
    return [
      "entity",
      "dependency",
      dependencyPlugin,
      entity,
      "list",
      options ?? null,
    ] as const;
  },
  /**
   * Build the local key for one entity exposed by a declared plugin dependency.
   *
   * @param dependencyPlugin Identifier of the dependency plugin.
   * @param entity Entity resource name exposed by that dependency.
   * @param pid Persistent entity identifier.
   * @returns Stable local dependency-entity get key.
   */
  dependencyGet(dependencyPlugin: string, entity: string, pid: string) {
    return [
      "entity",
      "dependency",
      dependencyPlugin,
      entity,
      "get",
      pid,
    ] as const;
  },
};
