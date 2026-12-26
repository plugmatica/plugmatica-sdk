import * as React from "react";

import { usePluginNavigation } from "./runtime";

/**
 * Route-parameter object inferred from a Plugmatica route pattern.
 */
export type PluginRouteParams<TPattern extends string> = {
  [TName in RequiredRouteParamNames<TPattern>]: string;
} & {
  [TName in OptionalRouteParamNames<TPattern>]?: string;
};

type RouteParamTokens<TPattern extends string> =
  TPattern extends `${string}:${infer Param}/${infer Rest}`
    ? Param | RouteParamTokens<`/${Rest}`>
    : TPattern extends `${string}:${infer Param}`
      ? Param
      : never;

type RequiredRouteParamNames<TPattern extends string> =
  RouteParamTokens<TPattern> extends infer TParam extends string
    ? TParam extends `${string}?`
      ? never
      : CleanParam<TParam>
    : never;

type OptionalRouteParamNames<TPattern extends string> =
  RouteParamTokens<TPattern> extends infer TParam extends string
    ? TParam extends `${infer Name}?`
      ? Name
      : never
    : never;

type CleanParam<TParam extends string> = TParam extends `${infer Name}?`
  ? Name
  : TParam extends `${infer Name}*`
    ? Name
    : TParam;

/**
 * Match a router-agnostic plugin route pattern against a path.
 *
 * Supported segments are static text, `:param`, optional trailing `:param?`
 * and trailing catch-all `:param*`. Query/hash are ignored and parameters are
 * decoded exactly once. Trailing slashes are normalised.
 *
 * @param pattern Plugmatica route pattern to match.
 * @param path Path to match; query and hash components are ignored.
 * @returns Decoded route parameters when the pattern matches; otherwise `null`.
 * @example
 * ```ts
 * const match = matchPluginRoute("/customers/:pid", "/customers/cus_123");
 * // { pid: "cus_123" }
 * ```
 */
export function matchPluginRoute<const TPattern extends string>(
  pattern: TPattern,
  path: string,
): PluginRouteParams<TPattern> | null {
  const patternSegments = segments(normalizePluginPattern(pattern));
  const pathSegments = segments(normalizePluginPath(path));
  const params: Record<string, string> = {};

  let pathIndex = 0;
  for (
    let patternIndex = 0;
    patternIndex < patternSegments.length;
    patternIndex += 1
  ) {
    const segment = patternSegments[patternIndex]!;

    if (!segment.startsWith(":")) {
      const value = pathSegments[pathIndex];
      if (value == null || decodeSegment(value) !== segment) return null;
      pathIndex += 1;
      continue;
    }

    const raw = segment.slice(1);
    const catchAll = raw.endsWith("*");
    const optional = raw.endsWith("?");
    const name = raw.replace(/[?*]$/, "");
    if (!name)
      throw new Error(`Invalid Plugmatica route pattern '${pattern}'.`);

    if (catchAll) {
      if (patternIndex !== patternSegments.length - 1) {
        throw new Error(
          `Catch-all route parameter ':${raw}' must be the final segment.`,
        );
      }
      setRouteParam(
        params,
        name,
        pathSegments.slice(pathIndex).map(decodeSegment).join("/"),
      );
      pathIndex = pathSegments.length;
      break;
    }

    const value = pathSegments[pathIndex];
    if (value == null) {
      if (optional && patternIndex === patternSegments.length - 1) continue;
      return null;
    }

    setRouteParam(params, name, decodeSegment(value));
    pathIndex += 1;
  }

  if (pathIndex !== pathSegments.length) return null;
  return params as PluginRouteParams<TPattern>;
}

/** Current host route, with subscription when the host exposes navigation events. */
/**
 * @returns Host-supplied path, including query and hash when provided.
 */
export function usePluginCurrentPath(): string {
  const navigation = usePluginNavigation();
  const subscribe = React.useCallback(
    (listener: () => void) =>
      navigation.subscribe?.(listener) ?? noopSubscribe(),
    [navigation],
  );
  const snapshot = React.useCallback(
    () => navigation.currentPath(),
    [navigation],
  );
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * Match a Plugmatica route pattern against the current host path.
 *
 * @param pattern Plugmatica route pattern to match.
 * @returns Decoded route parameters for the current path, or `null`.
 */
export function usePluginRouteMatch<const TPattern extends string>(
  pattern: TPattern,
): PluginRouteParams<TPattern> | null {
  return matchPluginRoute(pattern, usePluginCurrentPath());
}

/** Remove query/hash, ensure a leading slash and collapse a trailing slash. */
/**
 * @param value Input value to normalize/convert.
 * @returns Normalized leading-slash path without query/hash/trailing slash noise.
 */
export function normalizePluginPath(value: string): string {
  const withoutHash = value.split("#", 1)[0] ?? "";
  const withoutQuery = withoutHash.split("?", 1)[0] ?? "";
  const withLeadingSlash = withoutQuery.startsWith("/")
    ? withoutQuery
    : `/${withoutQuery}`;
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : "/";
}

function normalizePluginPattern(value: string): string {
  const trimmed = value.trim();
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : "/";
}

function segments(value: string): string[] {
  return value === "/" ? [] : value.slice(1).split("/");
}

function setRouteParam(
  params: Record<string, string>,
  name: string,
  value: string,
): void {
  // Assigning to {}["__proto__"] invokes Object.prototype's setter instead
  // of creating a route field. Preserve the existing plain-object API while
  // ensuring even unusual (but valid) route parameter names are addressable.
  if (name === "__proto__") {
    Object.defineProperty(params, name, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  } else {
    params[name] = value;
  }
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    throw new Error(
      `Invalid percent-encoding in plugin route segment '${value}'.`,
      {
        cause: error,
      },
    );
  }
}

function noopSubscribe(): () => void {
  return () => undefined;
}
