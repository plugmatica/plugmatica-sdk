import { createFallbackScopedI18n, type ScopedI18nApi } from "@plugmatica/i18n";
import type {
  EntityEnvelope,
  EntityListOptions,
  EntityListResponse,
  EntityUpdate,
  OwnerEntityClient,
  PluginApiClient,
  PluginApiRequestOptions,
  PluginApiResponseMeta,
} from "@plugmatica/plugin-sdk";

/** Captured request passed to a mock scoped plugin API handler. */
export type MockApiRequest = Readonly<{
  method: string;
  path: string;
  body?: unknown;
  /** Request settings, including the original AbortSignal when supplied. */
  options?: PluginApiRequestOptions;
}>;

/**
 * Handles one request made through a mock scoped plugin API client.
 *
 * @param request - HTTP-like method, plugin-relative path, and optional request body.
 * @returns The response value or a promise resolving to it.
 */
export type MockApiHandler = (
  request: MockApiRequest,
) => unknown | Promise<unknown>;

/**
 * Creates a plugin-scoped API client backed by deterministic in-memory handlers.
 * Every request is appended to the returned `requests` array for assertions.
 * When callers supply request options, handlers receive those options and abort
 * signals in the request record. An abort rejects an in-flight mock call with
 * the caller's original reason; handlers remain responsible for their own work.
 *
 * @param options - Per-method/path handlers and an optional fallback handler.
 * @returns A `PluginApiClient` plus its ordered captured-request list.
 *
 * @example
 * ```ts
 * const api = createMockScopedPluginApi({
 *   handlers: {
 *     "GET /customers": () => [{ pid: "customer-1" }],
 *   },
 * });
 * const customers = await api.get("/customers");
 * expect(api.requests).toHaveLength(1);
 * ```
 */
export function createMockScopedPluginApi(
  options: {
    handlers?: Readonly<Record<string, MockApiHandler>>;
    defaultHandler?: MockApiHandler;
  } = {},
): PluginApiClient & { readonly requests: MockApiRequest[] } {
  const requests: MockApiRequest[] = [];
  const invoke = async <T>(
    method: string,
    path: string,
    body?: unknown,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<T> => {
    // Preserve the existing request-record shape for calls without options.
    const request: MockApiRequest =
      requestOptions === undefined
        ? { method, path, body }
        : { method, path, body, options: requestOptions };
    requests.push(request);
    const handler =
      options.handlers?.[`${method} ${path}`] ?? options.defaultHandler;
    if (!handler)
      throw new Error(`No mock plugin API handler for ${method} ${path}.`);

    const signal = requestOptions?.signal;
    if (signal?.aborted) throw mockAbortReason(signal);
    if (!signal) return (await handler(request)) as T;

    // A fetch-backed API rejects while its handler is still pending. Match that
    // contract without requiring each test handler to implement abort listeners.
    // Both settlement paths remove the listener; an ignored late response never
    // resurrects a cancelled request or causes an unhandled rejection.
    return await new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener("abort", onAbort);
        reject(mockAbortReason(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
        return;
      }
      try {
        Promise.resolve(handler(request)).then(
          (value) => {
            signal.removeEventListener("abort", onAbort);
            resolve(value as T);
          },
          (error) => {
            signal.removeEventListener("abort", onAbort);
            reject(error);
          },
        );
      } catch (error) {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    });
  };
  const meta = async <T>(
    method: string,
    path: string,
    body?: unknown,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>> => ({
    data: await invoke<T>(method, path, body, requestOptions),
    status: 200,
    statusText: "OK",
    headers: {},
    requestId: null,
    invocationId: null,
  });
  return {
    requests,
    get: <T>(p: string, o?: PluginApiRequestOptions) =>
      invoke<T>("GET", p, undefined, o),
    getBlob: (p, o) => invoke<Blob>("GET", p, undefined, o),
    getTransferBlob: (p, o) =>
      invoke<Blob>("GET_TRANSFER", p, undefined, o),
    uploadTransfer: <T>(p: string, b: Blob, o?: PluginApiRequestOptions) =>
      invoke<T>("PUT_TRANSFER", p, b, o),
    getArrayBuffer: (p, o) =>
      invoke<ArrayBuffer>("GET", p, undefined, o),
    post: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      invoke<T>("POST", p, b, o),
    put: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      invoke<T>("PUT", p, b, o),
    patch: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      invoke<T>("PATCH", p, b, o),
    delete: <T>(p: string, o?: PluginApiRequestOptions) =>
      invoke<T>("DELETE", p, undefined, o),
    getWithMeta: <T>(p: string, o?: PluginApiRequestOptions) =>
      meta<T>("GET", p, undefined, o),
    postWithMeta: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      meta<T>("POST", p, b, o),
    putWithMeta: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      meta<T>("PUT", p, b, o),
    patchWithMeta: <T>(p: string, b?: unknown, o?: PluginApiRequestOptions) =>
      meta<T>("PATCH", p, b, o),
    deleteWithMeta: <T>(p: string, o?: PluginApiRequestOptions) =>
      meta<T>("DELETE", p, undefined, o),
  };
}

function mockAbortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ?? new DOMException("The request was aborted.", "AbortError")
  );
}

/**
 * Creates a synchronous, always-ready scoped i18n API for component and hook tests.
 *
 * @param namespace - Namespace reported by the mock and used for scoped messages.
 * @param locale - Locale used by date/number/currency formatters.
 * @returns A deterministic `ScopedI18nApi` implementation.
 */
export function createMockI18n(
  namespace = "plugmatica.test",
  locale = "en",
): ScopedI18nApi {
  const fallback = createFallbackScopedI18n(namespace, locale);
  return {
    ...fallback,
    t: (reference, values) =>
      values ? `${reference}:${JSON.stringify(values)}` : reference,
  };
}

/**
 * Creates an in-memory owner-entity client with revision checks and CRUD behaviour.
 *
 * @param initial - Initial entity values. Each item must include a stable `pid`.
 * @returns Owner-entity CRUD methods plus the backing envelope map for assertions.
 *
 * @example
 * ```ts
 * const entities = createMockEntityApi([{ pid: "customer-1", name: "Acme" }]);
 * const customer = await entities.get("customer-1");
 * await entities.update("customer-1", {
 *   expectedRevision: customer.revision,
 *   patch: { name: "Acme Ltd" },
 * });
 * ```
 */
export function createMockEntityApi<T extends Record<string, unknown>>(
  initial: readonly (T & { pid: string })[] = [],
): Pick<
  OwnerEntityClient<T>,
  "list" | "get" | "create" | "update" | "delete"
> & { readonly values: Map<string, EntityEnvelope<T>> } {
  let next = initial.length + 1;
  const values = new Map<string, EntityEnvelope<T>>();
  for (const item of initial)
    values.set(item.pid, { value: item, revision: 1, schemaVersion: 1 });
  return {
    values,
    async list(_options?: EntityListOptions): Promise<EntityListResponse<T>> {
      return { items: [...values.values()], nextCursor: null };
    },
    async get(pid) {
      const value = values.get(pid);
      if (!value) throw new Error(`Entity '${pid}' not found.`);
      return value;
    },
    async create(value) {
      const pid = String(
        (value as { pid?: unknown }).pid ?? `entity-${next++}`,
      );

      const entity = {
        ...value,
        pid,
      } as unknown as T;

      const envelope: EntityEnvelope<T> = {
        value: entity,
        revision: 1,
        schemaVersion: 1,
      };

      values.set(pid, envelope);

      return envelope;
    },
    async update(pid, update: EntityUpdate<T>) {
      const current = values.get(pid);
      if (!current) throw new Error(`Entity '${pid}' not found.`);
      if (current.revision !== update.expectedRevision)
        throw new Error(`Revision mismatch for '${pid}'.`);
      const envelope = {
        value: { ...current.value, ...update.patch },
        revision: current.revision + 1,
        schemaVersion: current.schemaVersion,
      };
      values.set(pid, envelope);
      return envelope;
    },
    async delete(pid, expectedRevision) {
      const current = values.get(pid);
      if (!current) throw new Error(`Entity '${pid}' not found.`);
      if (current.revision !== expectedRevision)
        throw new Error(`Revision mismatch for '${pid}'.`);
      values.delete(pid);
      return { deleted: true as const, pid };
    },
  };
}
