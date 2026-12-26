import { usePluginApi } from "@plugmatica/plugin-sdk";
import * as React from "react";
import {
  useAsyncResource,
  type ResourceOptions,
  type ResourceState,
} from "./useAsyncResource";

/**
 * A read-only, uncached request against the current plugin's scoped API.
 * No body means GET; any JSON body (including null/false/0) means POST.
 * Use POST only for read/search endpoints, never for creation side effects.
 */
export function usePluginResource<T>(
  path: string,
  body?: unknown,
  options: ResourceOptions = {},
): ResourceState<T> {
  const api = usePluginApi();
  const hasBody = body !== undefined;
  const bodyKey = hasBody ? JSON.stringify(body) : undefined;
  const load = React.useCallback(
    (signal: AbortSignal) => {
      if (hasBody && bodyKey === undefined) {
        throw new TypeError("Resource body must be JSON serializable");
      }
      return bodyKey === undefined
        ? api.get<T>(path, { signal })
        : api.post<T>(path, JSON.parse(bodyKey), { signal });
      // Only serialized content, not the caller's object identity, changes a read.
    },
    [api, path, bodyKey, hasBody],
  );
  // Retaining a previous filter page must never retain a different plugin/session.
  return useAsyncResource(load, { ...options, scopeKey: api });
}
