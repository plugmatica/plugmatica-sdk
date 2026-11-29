import type {
  EntityEnvelope,
  EntityListOptions,
  EntityListResponse,
  EntityReferenceOption,
  EntityReferenceSearchOptions,
  EntityReferenceSearchResponse,
} from "@plugmatica/plugin-sdk";
import { dependencyEntity, ownerEntity } from "@plugmatica/plugin-sdk";
import type { UseQueryOptions, QueryKey } from "@tanstack/react-query";
import * as React from "react";

import type { PluginQueryError } from "./errors";
import { usePluginQuery } from "./hooks";
import { pluginEntityQueryKeys } from "./keys";

/**
 * TanStack Query options accepted by the entity convenience hooks.
 *
 * `queryKey` and `queryFn` are intentionally omitted because the helpers derive
 * a stable object-resource key and execute the correct Plugmatica entity client.
 */
export type PluginEntityQueryOptions<TQueryFnData, TData = TQueryFnData> = Omit<
  UseQueryOptions<TQueryFnData, PluginQueryError, TData, QueryKey>,
  "queryKey" | "queryFn"
>;

/**
 * Query a list of entities owned by the current plugin.
 *
 * @param entity Entity resource name declared by the current plugin.
 * @param listOptions Object-resource list/filter/pagination options.
 * @param options TanStack Query options such as `select`, `enabled` or `staleTime`.
 * @returns Plugin-scoped TanStack Query result for the entity list.
 *
 * @example
 * ```tsx
 * const customers = useOwnerEntityListQuery<Customer>("customer", {
 *   limit: 50,
 * });
 * ```
 */
export function useOwnerEntityListQuery<
  T extends Record<string, unknown>,
  TData = EntityListResponse<T>,
>(
  entity: string,
  listOptions?: EntityListOptions,
  options: PluginEntityQueryOptions<EntityListResponse<T>, TData> = {},
) {
  return usePluginQuery<EntityListResponse<T>, TData>({
    ...options,
    key: pluginEntityQueryKeys.ownerList(entity, listOptions),
    query: ({ api, signal }) =>
      ownerEntity<T>(api, entity).list(listOptions, { signal }),
  });
}

/**
 * Query one entity owned by the current plugin.
 *
 * @param entity Entity resource name declared by the current plugin.
 * @param pid Persistent entity identifier.
 * @param options TanStack Query options such as `select`, `enabled` or `staleTime`.
 * @returns Plugin-scoped TanStack Query result for the entity envelope.
 *
 * @example
 * ```tsx
 * const customer = useOwnerEntityGetQuery<Customer>("customer", customerPid);
 * ```
 */
export function useOwnerEntityGetQuery<
  T extends Record<string, unknown>,
  TData = EntityEnvelope<T>,
>(
  entity: string,
  pid: string,
  options: PluginEntityQueryOptions<EntityEnvelope<T>, TData> = {},
) {
  return usePluginQuery<EntityEnvelope<T>, TData>({
    ...options,
    key: pluginEntityQueryKeys.ownerGet(entity, pid),
    query: ({ api, signal }) =>
      ownerEntity<T>(api, entity).get(pid, { signal }),
  });
}

/**
 * Query a list of entities exposed by a declared plugin dependency.
 *
 * @param dependencyPlugin Identifier of the dependency plugin that owns the entity.
 * @param entity Entity resource name exposed by the dependency.
 * @param listOptions Object-resource list/filter/pagination options.
 * @param options TanStack Query options such as `select`, `enabled` or `staleTime`.
 * @returns Plugin-scoped TanStack Query result for the dependency entity list.
 *
 * @example
 * ```tsx
 * const customers = useDependencyEntityListQuery<Customer>(
 *   "plugmatica.customer",
 *   "customer",
 *   { limit: 25 },
 * );
 * ```
 */
export function useDependencyEntityListQuery<
  T extends Record<string, unknown>,
  TData = EntityListResponse<T>,
>(
  dependencyPlugin: string,
  entity: string,
  listOptions?: EntityListOptions,
  options: PluginEntityQueryOptions<EntityListResponse<T>, TData> = {},
) {
  return usePluginQuery<EntityListResponse<T>, TData>({
    ...options,
    key: pluginEntityQueryKeys.dependencyList(
      dependencyPlugin,
      entity,
      listOptions,
    ),
    query: ({ api, signal }) =>
      dependencyEntity<T>(api, dependencyPlugin, entity).list(listOptions, {
        signal,
      }),
  });
}

/**
 * Query one entity exposed by a declared plugin dependency.
 *
 * @param dependencyPlugin Identifier of the dependency plugin that owns the entity.
 * @param entity Entity resource name exposed by the dependency.
 * @param pid Persistent entity identifier.
 * @param options TanStack Query options such as `select`, `enabled` or `staleTime`.
 * @returns Plugin-scoped TanStack Query result for the dependency entity envelope.
 *
 * @example
 * ```tsx
 * const customer = useDependencyEntityGetQuery<Customer>(
 *   "plugmatica.customer",
 *   "customer",
 *   customerPid,
 * );
 * ```
 */
export function useDependencyEntityGetQuery<
  T extends Record<string, unknown>,
  TData = EntityEnvelope<T>,
>(
  dependencyPlugin: string,
  entity: string,
  pid: string,
  options: PluginEntityQueryOptions<EntityEnvelope<T>, TData> = {},
) {
  return usePluginQuery<EntityEnvelope<T>, TData>({
    ...options,
    key: pluginEntityQueryKeys.dependencyGet(dependencyPlugin, entity, pid),
    query: ({ api, signal }) =>
      dependencyEntity<T>(api, dependencyPlugin, entity).get(pid, { signal }),
  });
}

/**
 * Standard client-side policy for searchable EntityRef lookups.
 *
 * Reference search deliberately does not enumerate the target collection when
 * opened. Queries start after two meaningful characters and are debounced so
 * independently authored plugins get the same bounded behaviour by default.
 */
export const entityReferenceSearchDefaults = {
  minLength: 2,
  debounceMs: 250,
  limit: 20,
} as const;

function useDebouncedReferenceSearchText(value: string): string {
  const [debounced, setDebounced] = React.useState("");

  React.useEffect(() => {
    const timer = globalThis.setTimeout(
      () => setDebounced(value),
      entityReferenceSearchDefaults.debounceMs,
    );
    return () => globalThis.clearTimeout(timer);
  }, [value]);

  return debounced;
}

/**
 * Search the target of an EntityRef field declared by an entity owned by the
 * current plugin. The target plugin/entity is resolved by the runtime from the
 * effective schema; callers name only their own entity and field. Search is
 * bounded by the standard EntityRef minimum length, debounce and page-size
 * defaults so opening a picker never enumerates the complete target entity.
 */
export function useOwnerEntityReferenceSearchQuery(
  entity: string,
  field: string,
  searchOptions?: EntityReferenceSearchOptions,
  options: PluginEntityQueryOptions<EntityReferenceSearchResponse> = {},
) {
  const normalizedText = searchOptions?.text?.trim() ?? "";
  const debouncedText = useDebouncedReferenceSearchText(normalizedText);
  const resolvedSearchOptions: EntityReferenceSearchOptions = {
    ...searchOptions,
    text: debouncedText,
    limit: searchOptions?.limit ?? entityReferenceSearchDefaults.limit,
  };
  const inputReady =
    normalizedText.length >= entityReferenceSearchDefaults.minLength;
  const isDebouncing = inputReady && normalizedText !== debouncedText;
  const searchReady =
    inputReady &&
    debouncedText.length >= entityReferenceSearchDefaults.minLength;
  const callerEnabled = options.enabled;
  const enabled: typeof options.enabled =
    typeof callerEnabled === "function"
      ? (query) => searchReady && callerEnabled(query)
      : searchReady && (callerEnabled ?? true);

  const query = usePluginQuery<EntityReferenceSearchResponse>({
    ...options,
    enabled,
    key: pluginEntityQueryKeys.ownerReferenceSearch(
      entity,
      field,
      resolvedSearchOptions,
    ),
    query: ({ api, signal }) =>
      ownerEntity<Record<string, unknown>>(api, entity)
        .reference(field)
        .search(resolvedSearchOptions, { signal }),
  });

  return { ...query, isDebouncing };
}

/** Resolve one existing EntityRef PID through an owned entity field. */
export function useOwnerEntityReferenceGetQuery(
  entity: string,
  field: string,
  pid: string,
  options: PluginEntityQueryOptions<EntityReferenceOption> = {},
) {
  return usePluginQuery<EntityReferenceOption>({
    ...options,
    key: pluginEntityQueryKeys.ownerReferenceGet(entity, field, pid),
    query: ({ api, signal }) =>
      ownerEntity<Record<string, unknown>>(api, entity)
        .reference(field)
        .resolve(pid, { signal }),
  });
}

/** Resolve a bounded set of existing EntityRef PIDs through an owned field. */
export function useOwnerEntityReferenceManyQuery(
  entity: string,
  field: string,
  pids: readonly string[],
  options: PluginEntityQueryOptions<EntityReferenceOption[]> = {},
) {
  const normalized = [
    ...new Set(pids.map((pid) => pid.trim()).filter(Boolean)),
  ].sort();
  return usePluginQuery<EntityReferenceOption[]>({
    ...options,
    key: pluginEntityQueryKeys.ownerReferenceMany(entity, field, normalized),
    query: ({ api, signal }) =>
      ownerEntity<Record<string, unknown>>(api, entity)
        .reference(field)
        .resolveMany(normalized, { signal }),
  });
}
