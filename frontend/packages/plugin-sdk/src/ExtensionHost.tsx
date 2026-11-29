import type {
  ExtensionSurface,
  RuntimeUiExtension,
} from "@plugmatica/core-sdk";
import {
  ExtensionBoundary,
  useUiExtensionEnvironmentKey,
} from "@plugmatica/ui-kit/host";
import * as React from "react";

import { PluginRuntimeProvider, createPluginRuntime } from "./runtime";
import { toUiExtensionRuntimeError } from "./runtimeErrors";
import type { UiExtensionRuntimeError } from "./runtimeErrors";
import type {
  ExtensionLifecycleContext,
  ExtensionRenderContext,
} from "./types";
import type {
  LoadedRenderableUiExtension,
  RenderableUiExtensionResolution,
  UiExtensionResolver,
} from "./UiExtensionResolver";

/**
 * How `ExtensionHost` reacts when one matched UI extension fails to resolve or render.
 */
export type ExtensionFailurePolicy =
  "ignore" | "fallback" | "fail-surface" | "fail-page";

/**
 * Props used by the host-facing `ExtensionHost` component.
 */
export type ExtensionHostProps<TPayload = unknown> = {
  /**
   * UI extension resolver used by the host component.
   */
  resolver: UiExtensionResolver;
  /**
   * Semantic extension surface.
   */
  surface: ExtensionSurface;
  /**
   * Stable semantic key identifying the concrete surface.
   */
  surfaceKey: string;
  /**
   * Extension point within the surface.
   */
  point: string;
  /**
   * Runtime identity of the concrete mounted surface instance.
   */
  instanceKey?: string;
  /**
   * Host-owned context for the concrete surface instance.
   */
  extensionContext?: unknown;
  /**
   * Operation/event/render payload.
   */
  payload?: TPayload;
  /** False means the surface is not currently rendered/active; no module work is performed. */
  active?: boolean;
  /** Host-only resilience control. Normal semantic components use the safe fallback default. */
  failurePolicy?: ExtensionFailurePolicy;
  /**
   * Content rendered while a plugin/extension module is loading.
   */
  loadingFallback?: React.ReactNode;
  /**
   * Content rendered when no matching UI extension contributes content.
   */
  emptyFallback?: React.ReactNode;
  /**
   * Optional renderer used when a plugin/extension fails.
   *
   * @param error Error passed to the fallback renderer.
   * @returns Result returned by errorFallback.
   */
  errorFallback?: (error: Error) => React.ReactNode;
  /**
   * CSS class applied to the extension host wrapper.
   */
  className?: string;
  /**
   * CSS class applied to each resolved extension item.
   */
  itemClassName?: string;
};

/**
 * Resolve and render UI extensions for one registered host surface/point.
 *
 * @param props Component/provider properties.
 * @returns Rendered extension host content.
 */
export function ExtensionHost<TPayload = unknown>({
  resolver,
  surface,
  surfaceKey,
  point,
  instanceKey,
  extensionContext,
  payload,
  active = true,
  failurePolicy = "fallback",
  loadingFallback = null,
  emptyFallback = null,
  errorFallback,
  className,
  itemClassName,
}: ExtensionHostProps<TPayload>) {
  const extensionEnvironmentKey = useUiExtensionEnvironmentKey();
  const stablePayload = useShallowStablePayload(payload);
  const routePath = resolver.routePath;
  const [state, setState] = React.useState<{
    resolved: boolean;
    loading: boolean;
    error: Error | null;
    entries: RenderableUiExtensionResolution<TPayload>[];
  }>({
    resolved: !active,
    loading: active,
    error: null,
    entries: [],
  });

  React.useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    if (!active) {
      setState({ resolved: true, loading: false, error: null, entries: [] });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    // Re-evaluate visibility/order without tearing down contributions that are
    // already mounted. This is effectively stale-while-revalidate for the
    // extension surface and prevents route/payload refreshes from causing a
    // loading flicker plus onUnmount/onMount lifecycle churn.
    setState((current) => ({ ...current, loading: true, error: null }));

    void resolver
      .resolveRenderableSettled({
        surface,
        surfaceKey,
        point,
        instanceKey,
        extensionContext,
        payload: stablePayload,
        signal: controller.signal,
      })
      .then((entries) => {
        if (!cancelled) {
          setState({ resolved: true, loading: false, error: null, entries });
        }
      })
      .catch((value: unknown) => {
        if (!cancelled) {
          const error =
            value instanceof Error ? value : new Error(String(value));
          resolver.observer?.emit({
            level: "error",
            area: "ui_extension",
            action: "surface_resolution",
            status: "failed",
            message: error.message,
            targetPluginIdentifier: resolver.targetPluginIdentifier,
            surface,
            surfaceKey,
            point,
            routePath: resolver.routePath,
          });
          setState((current) => ({
            resolved: true,
            loading: false,
            error,
            entries: current.entries,
          }));
        }
      });

    return () => {
      cancelled = true;
      controller.abort(
        new DOMException(
          "Extension surface resolution became stale.",
          "AbortError",
        ),
      );
    };
  }, [
    active,
    extensionEnvironmentKey,
    extensionContext,
    instanceKey,
    point,
    resolver,
    stablePayload,
    surface,
    surfaceKey,
  ]);

  if (!active) {
    return <>{emptyFallback}</>;
  }

  if (state.loading && !state.resolved) {
    return <>{loadingFallback}</>;
  }

  if (state.error) {
    if (failurePolicy === "fail-page") throw state.error;
    if (failurePolicy === "ignore") return <>{emptyFallback}</>;
    return (
      <>{errorFallback?.(state.error) ?? defaultFailureFallback(state.error)}</>
    );
  }

  const failures = state.entries.filter((entry) => entry.status === "failed");

  if (failures.length > 0 && failurePolicy === "fail-page") {
    throw failures[0]!.error;
  }

  if (failures.length > 0 && failurePolicy === "fail-surface") {
    const error = aggregateSurfaceFailure(
      failures.map((entry) => entry.error),
      surface,
      surfaceKey,
      point,
    );
    return <>{errorFallback?.(error) ?? defaultFailureFallback(error)}</>;
  }

  const visibleEntries =
    failurePolicy === "ignore"
      ? state.entries.filter((entry) => entry.status === "loaded")
      : state.entries;

  if (visibleEntries.length === 0) {
    return <>{emptyFallback}</>;
  }

  const content = (
    <div
      className={className}
      data-extension-host-surface={surface}
      data-extension-host-key={surfaceKey}
      data-extension-host-point={point}
      data-extension-target-plugin={resolver.targetPluginIdentifier}
      data-extension-failure-policy={failurePolicy}
    >
      {visibleEntries.map((resolution) =>
        resolution.status === "failed" ? (
          <FailedHostedExtension
            key={resolution.item.id}
            item={resolution.item}
            error={resolution.error}
            errorFallback={errorFallback}
          />
        ) : (
          <HostedExtension
            key={resolution.item.id}
            resolver={resolver}
            entry={resolution.entry}
            surface={surface}
            surfaceKey={surfaceKey}
            point={point}
            instanceKey={instanceKey}
            extensionContext={extensionContext}
            payload={stablePayload}
            routePath={routePath}
            className={itemClassName}
            failurePolicy={failurePolicy}
            errorFallback={errorFallback}
          />
        ),
      )}
    </div>
  );

  if (failurePolicy !== "fail-surface") return content;

  return (
    <ExtensionBoundary
      resetKey={`${surface}:${surfaceKey}:${point}`}
      fallback={({ error }) =>
        errorFallback?.(error) ?? defaultFailureFallback(error)
      }
      onError={(error) => {
        resolver.observer?.emit({
          level: "error",
          area: "ui_extension",
          action: "surface_render",
          status: "failed",
          message: error.message,
          targetPluginIdentifier: resolver.targetPluginIdentifier,
          surface,
          surfaceKey,
          point,
          routePath: resolver.routePath,
        });
      }}
    >
      {content}
    </ExtensionBoundary>
  );
}

function FailedHostedExtension({
  item,
  error,
  errorFallback,
}: {
  item: RuntimeUiExtension;
  error: UiExtensionRuntimeError;
  errorFallback?: (error: Error) => React.ReactNode;
}) {
  return (
    <div
      data-extension-id={item.id}
      data-extension-source-plugin={item.pluginIdentifier}
      data-extension-kind="ui"
      data-extension-status="failed"
    >
      {errorFallback?.(error) ?? defaultFailureFallback(error)}
    </div>
  );
}

function HostedExtensionImpl<TPayload>({
  resolver,
  entry,
  surface,
  surfaceKey,
  point,
  instanceKey,
  extensionContext,
  payload,
  routePath,
  className,
  failurePolicy,
  errorFallback,
}: {
  resolver: UiExtensionResolver;
  entry: LoadedRenderableUiExtension<TPayload>;
  surface: ExtensionSurface;
  surfaceKey: string;
  point: string;
  instanceKey?: string;
  extensionContext?: unknown;
  payload?: TPayload;
  routePath?: string | null;
  className?: string;
  failurePolicy: ExtensionFailurePolicy;
  errorFallback?: (error: Error) => React.ReactNode;
}) {
  const entryRef = React.useRef(entry);
  entryRef.current = entry;

  const runtime = React.useMemo(
    () => createPluginRuntime(entry.context),
    [entry.context],
  );
  const renderSignal = useMountedExtensionSignal([
    entry.item.id,
    instanceKey,
    point,
    resolver,
    surface,
    surfaceKey,
  ]);
  const renderContext = React.useMemo<ExtensionRenderContext<TPayload>>(
    () => ({
      context: entry.context,
      extension: entry.item,
      surface,
      surfaceKey,
      point,
      instanceKey,
      extensionContext,
      routePath,
      payload,
      signal: renderSignal,
    }),
    [
      entry.context,
      entry.item,
      extensionContext,
      instanceKey,
      payload,
      point,
      renderSignal,
      routePath,
      surface,
      surfaceKey,
    ],
  );

  React.useEffect(() => {
    const mountedEntry = entryRef.current;
    const lifecycleController = new AbortController();

    const lifecycleContext: ExtensionLifecycleContext = {
      context: mountedEntry.context,
      extension: mountedEntry.item,
      surface,
      surfaceKey,
      point,
      instanceKey,
      extensionContext,
      routePath: resolver.routePath,
      signal: lifecycleController.signal,
    };

    resolver.observer?.emit({
      level: "debug",
      area: "ui_extension",
      action: "mount",
      status: "completed",
      message: `Mounted '${mountedEntry.item.id}'.`,
      pluginIdentifier: mountedEntry.item.pluginIdentifier,
      targetPluginIdentifier: mountedEntry.item.targetPluginIdentifier,
      extensionId: mountedEntry.item.id,
      extensionKind: mountedEntry.item.kind,
      surface,
      surfaceKey,
      point,
      module: mountedEntry.item.module,
      routePath: resolver.routePath,
    });

    void runLifecycle(
      "onMount",
      () => mountedEntry.module.lifecycle?.onMount?.(lifecycleContext),
      resolver,
      mountedEntry,
      surface,
      surfaceKey,
      point,
    );

    return () => {
      lifecycleController.abort(
        new DOMException("Extension instance unmounted.", "AbortError"),
      );
      void runLifecycle(
        "onUnmount",
        () => mountedEntry.module.lifecycle?.onUnmount?.(lifecycleContext),
        resolver,
        mountedEntry,
        surface,
        surfaceKey,
        point,
      );

      resolver.observer?.emit({
        level: "debug",
        area: "ui_extension",
        action: "unmount",
        status: "completed",
        message: `Unmounted '${mountedEntry.item.id}'.`,
        pluginIdentifier: mountedEntry.item.pluginIdentifier,
        targetPluginIdentifier: mountedEntry.item.targetPluginIdentifier,
        extensionId: mountedEntry.item.id,
        extensionKind: mountedEntry.item.kind,
        surface,
        surfaceKey,
        point,
        module: mountedEntry.item.module,
        routePath: resolver.routePath,
      });
    };
  }, [
    entry.item.id,
    extensionContext,
    instanceKey,
    point,
    resolver,
    surface,
    surfaceKey,
  ]);

  const content = (
    <PluginRuntimeProvider value={runtime}>
      <ExtensionModuleContent
        entry={entry}
        renderContext={renderContext}
        className={className}
      />
    </PluginRuntimeProvider>
  );

  return (
    <ExtensionBoundary
      resetKey={entry.item.id}
      onError={(error) => {
        const wrapped = toUiExtensionRuntimeError(entry.item, error, "render");
        resolver.observer?.emit({
          level: "error",
          area: "ui_extension",
          action: "render",
          status: "failed",
          message: wrapped.message,
          pluginIdentifier: entry.item.pluginIdentifier,
          targetPluginIdentifier: entry.item.targetPluginIdentifier,
          extensionId: entry.item.id,
          extensionKind: entry.item.kind,
          surface,
          surfaceKey,
          point,
          module: entry.item.module,
          routePath,
          details: {
            code: wrapped.code,
            retryable: wrapped.retryable,
            ...(instanceKey ? { instanceKey } : {}),
          },
        });
      }}
      fallback={({ error }) => {
        const wrapped = toUiExtensionRuntimeError(entry.item, error, "render");
        if (failurePolicy === "ignore") return null;
        if (failurePolicy === "fail-surface" || failurePolicy === "fail-page") {
          return <RethrowExtensionFailure error={wrapped} />;
        }
        return errorFallback?.(wrapped) ?? defaultFailureFallback(wrapped);
      }}
    >
      {content}
    </ExtensionBoundary>
  );
}

const HostedExtension = React.memo(
  HostedExtensionImpl,
) as typeof HostedExtensionImpl;

/**
 * Lifetime signal for render-context work. React StrictMode intentionally
 * performs an effect cleanup/setup probe on first mount; deferring the abort
 * to a microtask lets that probe reacquire the same lifetime without exposing
 * a permanently-aborted signal, while real unmounts and identity changes still
 * cancel outstanding work before the next task.
 */
function useMountedExtensionSignal(
  dependencies: React.DependencyList,
): AbortSignal {
  const lifetime = React.useMemo(
    () => ({ controller: new AbortController(), mounted: false }),
    dependencies,
  );

  React.useEffect(() => {
    lifetime.mounted = true;
    return () => {
      lifetime.mounted = false;
      queueMicrotask(() => {
        if (!lifetime.mounted && !lifetime.controller.signal.aborted) {
          lifetime.controller.abort(
            new DOMException(
              "Extension render context became stale.",
              "AbortError",
            ),
          );
        }
      });
    };
  }, [lifetime]);

  return lifetime.controller.signal;
}

function ExtensionModuleContent<TPayload>({
  entry,
  renderContext,
  className,
}: {
  entry: LoadedRenderableUiExtension<TPayload>;
  renderContext: ExtensionRenderContext<TPayload>;
  className?: string;
}) {
  return (
    <div
      className={className}
      data-extension-id={entry.item.id}
      data-extension-source-plugin={entry.item.pluginIdentifier}
      data-extension-kind="ui"
      data-extension-status="loaded"
    >
      {entry.module.render(renderContext)}
    </div>
  );
}

function RethrowExtensionFailure({ error }: { error: Error }): never {
  throw error;
}

function defaultFailureFallback(error: Error): React.ReactNode {
  return (
    <div role="alert" data-extension-fallback="true">
      {error.message}
    </div>
  );
}

function aggregateSurfaceFailure(
  errors: readonly UiExtensionRuntimeError[],
  surface: ExtensionSurface,
  surfaceKey: string,
  point: string,
): Error {
  const identities = errors
    .map((error) => `${error.pluginIdentifier}:${error.extensionId}`)
    .join(", ");
  return new Error(
    `Extension surface '${surface}:${surfaceKey}:${point}' failed because ${errors.length} contribution(s) could not be loaded: ${identities}.`,
    { cause: errors[0] },
  );
}

function useShallowStablePayload<T>(value: T): T {
  const ref = React.useRef(value);

  if (!shallowPayloadEqual(ref.current, value)) {
    ref.current = value;
  }

  return ref.current;
}

function shallowPayloadEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object"
  ) {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (
      !Array.isArray(left) ||
      !Array.isArray(right) ||
      left.length !== right.length
    ) {
      return false;
    }
    return left.every((value, index) => Object.is(value, right[index]));
  }

  const leftPrototype = Object.getPrototypeOf(left);
  const rightPrototype = Object.getPrototypeOf(right);
  const plainPrototype =
    leftPrototype === Object.prototype || leftPrototype === null;
  if (!plainPrototype || leftPrototype !== rightPrototype) return false;

  const leftKeys = Reflect.ownKeys(left);
  const rightKeys = Reflect.ownKeys(right);
  if (leftKeys.length !== rightKeys.length) return false;

  const leftRecord = left as Record<PropertyKey, unknown>;
  const rightRecord = right as Record<PropertyKey, unknown>;

  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      Object.is(leftRecord[key], rightRecord[key]),
  );
}

async function runLifecycle<TPayload>(
  action: string,
  callback: () => void | Promise<void> | undefined,
  resolver: UiExtensionResolver,
  entry: LoadedRenderableUiExtension<TPayload>,
  surface: ExtensionSurface,
  surfaceKey: string,
  point: string,
): Promise<void> {
  try {
    await callback();
  } catch (value) {
    const error = value instanceof Error ? value : new Error(String(value));
    resolver.observer?.emit({
      level: "error",
      area: "ui_extension",
      action,
      status: "failed",
      message: error.message,
      pluginIdentifier: entry.item.pluginIdentifier,
      targetPluginIdentifier: entry.item.targetPluginIdentifier,
      extensionId: entry.item.id,
      extensionKind: entry.item.kind,
      surface,
      surfaceKey,
      point,
      module: entry.item.module,
      routePath: resolver.routePath,
      details: { stack: error.stack },
    });
  }
}
