import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  usePluginApi,
  usePluginContext,
  type PluginApiClient,
  type PluginIdentity,
} from "@plugmatica/plugin-sdk";

import {
  isAbortError,
  toPluginQueryError,
  type PluginQueryError,
} from "./errors";
import { pluginQueryKey, type PluginLocalQueryKey } from "./keys";

/** Context passed to a plugin query function. */
export type PluginQueryFunctionContext = {
  /** API client scoped to the current plugin runtime. */
  api: PluginApiClient;
  /** Identity of the plugin executing the query. */
  plugin: PluginIdentity;
  /** Abort signal controlled by TanStack Query for cancellation/unmount. */
  signal: AbortSignal;
  /** Fully scoped TanStack Query key after Plugmatica adds plugin identity. */
  queryKey: QueryKey;
};

/**
 * Options for `usePluginQuery`.
 *
 * This is the normal TanStack Query option surface minus `queryKey` and
 * `queryFn`, which are owned by Plugmatica so cache identity and error handling
 * remain plugin-scoped and consistent.
 */
export type UsePluginQueryOptions<TQueryFnData, TData = TQueryFnData> = Omit<
  UseQueryOptions<TQueryFnData, PluginQueryError, TData, QueryKey>,
  "queryKey" | "queryFn"
> & {
  /** Plugin-local cache key. Plugmatica prefixes the current plugin identity. */
  key: PluginLocalQueryKey;
  /**
   * Execute the query using the scoped plugin API/context.
   *
   * @param context Scoped API, plugin identity, cancellation signal and resolved query key.
   * @returns Raw query data before any TanStack `select` transformation.
   */
  query(context: PluginQueryFunctionContext): Promise<TQueryFnData>;
};

/**
 * Execute and cache a plugin-scoped query using TanStack Query.
 *
 * The hook injects the current `PluginApiClient`, plugin identity, cancellation
 * signal and fully scoped cache key. Non-abort failures are normalized to
 * `PluginQueryError`.
 *
 * @param options Plugin query key, query function and standard TanStack Query options.
 * @returns TanStack Query result whose error type is `PluginQueryError`.
 *
 * @example
 * ```tsx
 * const customers = usePluginQuery({
 *   key: ["customers", filters],
 *   query: ({ api, signal }) =>
 *     api.get<Customer[]>("/customers", { signal }),
 *   staleTime: 30_000,
 * });
 * ```
 */
export function usePluginQuery<TQueryFnData, TData = TQueryFnData>(
  options: UsePluginQueryOptions<TQueryFnData, TData>,
): UseQueryResult<TData, PluginQueryError> {
  const api = usePluginApi();
  const { plugin } = usePluginContext();
  const { key, query, ...queryOptions } = options;
  const queryKey = pluginQueryKey(plugin.identifier, key);

  return useQuery({
    ...queryOptions,
    queryKey,
    queryFn: async ({ signal, queryKey: resolvedKey }) => {
      try {
        return await query({ api, plugin, signal, queryKey: resolvedKey });
      } catch (error) {
        // Let TanStack Query observe native request cancellation rather than
        // disguising it as a user-visible data error.
        if (isAbortError(error)) throw error;
        throw toPluginQueryError(plugin.identifier, "query", error);
      }
    },
  });
}

/** Context passed to a plugin mutation function. */
export type PluginMutationFunctionContext<TVariables> = {
  /** API client scoped to the current plugin runtime. */
  api: PluginApiClient;
  /** Identity of the plugin executing the mutation. */
  plugin: PluginIdentity;
  /** Variables supplied to `mutate`/`mutateAsync`. */
  variables: TVariables;
};

/** One plugin-local query key to invalidate after a successful mutation. */
export type PluginQueryInvalidation = {
  /** Plugin-local key to invalidate. */
  key: PluginLocalQueryKey;
  /** Match only the exact scoped key instead of descendants. */
  exact?: boolean;
};

/**
 * Options for `usePluginMutation`.
 *
 * Plugmatica owns the mutation function wrapper so API context and normalized
 * errors are consistent. Successful mutations can declaratively invalidate one
 * or more plugin-local query keys before the caller's `onSuccess` callback runs.
 */
export type UsePluginMutationOptions<
  TData,
  TVariables,
  TContext = unknown,
> = Omit<
  UseMutationOptions<TData, PluginQueryError, TVariables, TContext>,
  "mutationFn" | "onSuccess"
> & {
  /**
   * Execute the write using the scoped plugin API/context.
   *
   * @param context Scoped API, plugin identity and variables supplied to the mutation.
   * @returns Mutation result exposed by TanStack Query.
   */
  mutation(context: PluginMutationFunctionContext<TVariables>): Promise<TData>;
  /**
   * Query keys to invalidate after success, or a callback that derives them
   * from the mutation result and variables.
   */
  invalidate?:
    | PluginQueryInvalidation
    | readonly PluginQueryInvalidation[]
    | ((
        data: TData,
        variables: TVariables,
      ) =>
        | PluginQueryInvalidation
        | readonly PluginQueryInvalidation[]
        | null
        | undefined);
  /** Optional TanStack Query success callback, invoked after invalidation finishes. */
  onSuccess?: UseMutationOptions<
    TData,
    PluginQueryError,
    TVariables,
    TContext
  >["onSuccess"];
};

/**
 * Execute a plugin-scoped mutation with normalized errors and declarative cache invalidation.
 *
 * @param options Mutation function, optional invalidation policy and standard TanStack Mutation options.
 * @returns TanStack Mutation result whose error type is `PluginQueryError`.
 *
 * @example
 * ```tsx
 * const saveCustomer = usePluginMutation<Customer, UpdateCustomer>({
 *   mutation: ({ api, variables }) =>
 *     api.put<Customer>(`/customers/${variables.pid}`, variables),
 *   invalidate: { key: ["customers"] },
 * });
 * ```
 */
export function usePluginMutation<TData, TVariables, TContext = unknown>(
  options: UsePluginMutationOptions<TData, TVariables, TContext>,
): UseMutationResult<TData, PluginQueryError, TVariables, TContext> {
  const api = usePluginApi();
  const { plugin } = usePluginContext();
  const queryClient = useQueryClient();
  const { mutation, invalidate, onSuccess, ...mutationOptions } = options;

  return useMutation({
    ...mutationOptions,
    mutationFn: async (variables) => {
      try {
        return await mutation({ api, plugin, variables });
      } catch (error) {
        throw toPluginQueryError(plugin.identifier, "mutation", error);
      }
    },
    onSuccess: async (data, variables, context, mutationContext) => {
      const requested =
        typeof invalidate === "function"
          ? invalidate(data, variables)
          : invalidate;
      const entries = requested
        ? Array.isArray(requested)
          ? requested
          : [requested]
        : [];

      await Promise.all(
        entries.map((entry) =>
          queryClient.invalidateQueries({
            queryKey: pluginQueryKey(plugin.identifier, entry.key),
            exact: entry.exact ?? false,
          }),
        ),
      );

      return onSuccess?.(data, variables, context, mutationContext);
    },
  });
}
