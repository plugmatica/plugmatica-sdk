import {
  isStandardExtensionSurface,
  validateStandardContribution,
  type ExtensionSurface,
  type RuntimeUiExtension,
} from "@plugmatica/core-sdk";
import {
  ExtensionBoundary,
  type UiResolvedContribution,
} from "@plugmatica/ui-kit/host";
import * as React from "react";

import {
  compareRuntimeExtensions,
  type ExtensionIndexReadOnly,
} from "./ExtensionIndex";
import {
  extensionErrorMessage,
  extensionRuntimeNow,
  pickExtensionCandidate,
} from "./extensionRuntimePrimitives";
import { ExtensionRegistrationCoordinator } from "./ExtensionRegistrationCoordinator";
import type { PluginRuntimeObserver } from "./hostObserver";
import type {
  FederatedModuleLoader,
  FederatedRemoteDescriptor,
} from "./hostTypes";
import { createPluginRuntime, PluginRuntimeProvider } from "./runtime";
import {
  toFederatedModuleLoadError,
  toUiExtensionRuntimeError,
  type UiExtensionRuntimeError,
} from "./runtimeErrors";
import type {
  ExtensionContributionContext,
  ExtensionLifecycleContext,
  ExtensionRenderContext,
  PluginRenderContext,
  RenderableUiExtensionModule,
  StructuredUiExtensionModule,
} from "./types";
import { loadFederatedModule } from "./useFederatedPlugin";

/**
 * Host dependencies required to resolve UI extension modules and contribution context.
 */
export type UiExtensionResolverOptions = {
  /**
   * Identifier of the plugin whose surface/operation is targeted.
   */
  targetPluginIdentifier: string;
  /**
   * Runtime extension index queried by the resolver/executor.
   */
  extensionIndex: ExtensionIndexReadOnly;
  /**
   * Host render context used as the owner of resolved extensions.
   */
  ownerContext: PluginRenderContext;
  /**
   * Current host route path when known.
   */
  routePath?: string | null | (() => string | null);
  /**
   * Host runtime observer used for diagnostics and tracing.
   */
  observer?: PluginRuntimeObserver | null;
  /**
   * Resolve a plugin identifier to its Module Federation remote.
   *
   * @param pluginIdentifier Plugin identifier to resolve/load.
   * @returns Result returned by resolveRemote.
   */
  resolveRemote(
    pluginIdentifier: string,
  ): FederatedRemoteDescriptor | null | undefined;
  /**
   * Build the scoped plugin render context for one extension descriptor.
   *
   * @param item Runtime extension descriptor being resolved/executed.
   * @returns Result returned by resolveContext.
   */
  resolveContext(item: RuntimeUiExtension): PluginRenderContext;
  /** Test/host seam; production defaults to Module Federation. */
  /**
   * @param pluginIdentifier Plugin identifier to resolve/load.
   * @param module Module Federation expose name.
   * @param remoteUrl Optional explicit remote entry URL.
   * @param remoteName Optional explicit Module Federation remote name.
   * @returns Result returned by loadModule.
   */
  loadModule?: FederatedModuleLoader;
};

/**
 * Successfully loaded renderable UI extension and its scoped runtime context.
 */
export type LoadedRenderableUiExtension<TPayload = unknown> = {
  /**
   * Item associated with this loaded renderable ui extension.
   */
  item: RuntimeUiExtension;
  /**
   * Module Federation expose name or generated contribution module path.
   */
  module: RenderableUiExtensionModule<TPayload>;
  /**
   * Scoped plugin render context.
   */
  context: PluginRenderContext;
  /**
   * Resolved ordering value used to sort contributions.
   */
  order: number;
};

/**
 * UI extension resolution failure retained by settled resolution.
 */
export type FailedRenderableUiExtension = {
  /**
   * Resolution/job/runtime status.
   */
  status: "failed";
  /**
   * Item associated with this failed renderable ui extension.
   */
  item: RuntimeUiExtension;
  /**
   * Failure value associated with the current operation.
   */
  error: UiExtensionRuntimeError;
  /**
   * Resolved ordering value used to sort contributions.
   */
  order: number;
};

/**
 * Discriminated successful UI extension resolution result.
 */
export type ResolvedRenderableUiExtension<TPayload = unknown> = {
  /**
   * Resolution/job/runtime status.
   */
  status: "loaded";
  /**
   * Resolved remote entry URL.
   */
  entry: LoadedRenderableUiExtension<TPayload>;
  /**
   * Item associated with this resolved renderable ui extension.
   */
  item: RuntimeUiExtension;
  /**
   * Resolved ordering value used to sort contributions.
   */
  order: number;
};

/**
 * Settled result for one renderable UI extension match.
 */
export type RenderableUiExtensionResolution<TPayload = unknown> =
  ResolvedRenderableUiExtension<TPayload> | FailedRenderableUiExtension;

/**
 * Host resolver for matching, loading and evaluating UI extension contributions.
 */
export class UiExtensionResolver {
  readonly #options: UiExtensionResolverOptions;
  readonly #registrationState = new ExtensionRegistrationCoordinator();

  constructor(options: UiExtensionResolverOptions) {
    this.#options = options;
  }

  /**
   * Return the host runtime observer configured for this resolver.
   *
   * @returns Result returned by observer.
   */
  get observer(): PluginRuntimeObserver | null | undefined {
    return this.#options.observer;
  }

  /**
   * Return the plugin identifier owning the target surface.
   *
   * @returns Result returned by targetPluginIdentifier.
   */
  get targetPluginIdentifier(): string {
    return this.#options.targetPluginIdentifier;
  }

  /**
   * Return the route path used to build extension lifecycle context.
   *
   * @returns Result returned by routePath.
   */
  get routePath(): string | null | undefined {
    const value = this.#options.routePath;
    return typeof value === "function" ? value() : value;
  }

  /**
   * Return normalized UI extensions matching one surface/key/point.
   *
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @param point Extension point within the surface.
   * @returns Result returned by matching.
   */
  matching(
    surface: ExtensionSurface,
    surfaceKey: string,
    point: string,
  ): readonly RuntimeUiExtension[] {
    const matches = this.#options.extensionIndex.ui(
      this.#options.targetPluginIdentifier,
      surface,
      surfaceKey,
      point,
    );

    // Empty lookups are the normal case for semantic UI-kit components. They
    // remain visible through the index/inspector without filling the runtime
    // event timeline with one event per empty point.
    if (matches.length > 0) {
      this.#options.observer?.emit({
        level: "debug",
        area: "ui_extension",
        action: "match",
        status: "matched",
        message: `${matches.length} extension(s) matched ${surface}:${surfaceKey}:${point}.`,
        targetPluginIdentifier: this.#options.targetPluginIdentifier,
        surface,
        surfaceKey,
        point,
        routePath: this.routePath,
        details: {
          matchedExtensionIds: matches.map((item) => item.id),
        },
      });
    }

    return matches;
  }
  async #ensureRegistered(
    item: RuntimeUiExtension,
    module: RenderableUiExtensionModule | StructuredUiExtensionModule,
    context: PluginRenderContext,
    request: {
      surface: ExtensionSurface;
      surfaceKey: string;
      point: string;
      instanceKey?: string;
      extensionContext?: unknown;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    const registrationKey = `${item.pluginIdentifier}@${item.pluginVersion}:${item.id}`;
    await this.#registrationState.run(registrationKey, async () => {
      const lifecycleContext: ExtensionLifecycleContext = {
        context,
        extension: item,
        surface: request.surface,
        surfaceKey: request.surfaceKey,
        point: request.point,
        instanceKey: request.instanceKey,
        extensionContext: request.extensionContext,
        routePath: this.routePath,
        signal: lifecycleSignal(request.signal),
      };
      await this.#safeLifecycle(item, "onRegister", () =>
        module.lifecycle?.onRegister?.(lifecycleContext),
      );
    });
  }
  /**
   * Resolve matching renderable extensions, throwing according to normal resolver semantics.
   *
   * @param request Request payload/options for this operation.
   * @returns Result returned by resolveRenderable.
   */
  async resolveRenderable<TPayload = unknown>(request: {
    surface: ExtensionSurface;
    surfaceKey: string;
    point: string;
    instanceKey?: string;
    extensionContext?: unknown;
    payload?: TPayload;
    signal?: AbortSignal;
  }): Promise<LoadedRenderableUiExtension<TPayload>[]> {
    const settled = await this.resolveRenderableSettled(request);
    return settled
      .filter(
        (value): value is ResolvedRenderableUiExtension<TPayload> =>
          value.status === "loaded",
      )
      .map((value) => value.entry);
  }

  /**
   * Resolve only the modules for the requested rendered surface while retaining
   * individual failures. ExtensionHost uses this to isolate one broken third-
   * party contribution without hiding the identity of the offender.
   */
  /**
   * @param request Request payload/options for this operation.
   * @returns Result returned by resolveRenderableSettled.
   */
  async resolveRenderableSettled<TPayload = unknown>(request: {
    surface: ExtensionSurface;
    surfaceKey: string;
    point: string;
    instanceKey?: string;
    extensionContext?: unknown;
    payload?: TPayload;
    signal?: AbortSignal;
  }): Promise<RenderableUiExtensionResolution<TPayload>[]> {
    const matches = this.matching(
      request.surface,
      request.surfaceKey,
      request.point,
    );

    if (matches.length === 0) {
      return [];
    }
    assertNotAborted(request.signal);

    const settled = await Promise.all(
      matches.map(
        async (
          item,
        ): Promise<RenderableUiExtensionResolution<TPayload> | null> => {
          try {
            const sourceContext = this.#options.resolveContext(item);

            // Source-plugin ownership includes its i18n namespace. Ensure the
            // source catalog is available before the federated module executes.
            await sourceContext.i18n?.ensureReady(request.signal);

            const module = await this.#loadModule(item);
            assertNotAborted(request.signal);
            const candidate = pickExtensionCandidate(module);
            let entry: LoadedRenderableUiExtension<TPayload> | null;

            if (typeof candidate === "function") {
              const Component = candidate as React.ComponentType;
              const renderable: RenderableUiExtensionModule<TPayload> = {
                render: () => <Component />,
              };
              entry = await this.#prepare(
                item,
                renderable,
                sourceContext,
                request,
              );
            } else {
              if (
                !candidate ||
                typeof candidate !== "object" ||
                typeof (candidate as { render?: unknown }).render !== "function"
              ) {
                throw new Error(
                  `Extension '${item.id}' must export a zero-prop React component or render(context).`,
                );
              }

              entry = await this.#prepare(
                item,
                candidate as RenderableUiExtensionModule<TPayload>,
                sourceContext,
                request,
              );
            }

            return entry
              ? { status: "loaded", entry, item, order: entry.order }
              : null;
          } catch (error) {
            if (isAbortError(error)) throw error;
            const resolvedError = toUiExtensionRuntimeError(item, error);
            this.#emitUiFailure(
              item,
              resolvedError,
              request,
              "resolve_renderable",
            );
            return {
              status: "failed",
              item,
              error: resolvedError,
              order: item.order,
            };
          }
        },
      ),
    );

    const resolved = settled
      .filter(
        (value): value is RenderableUiExtensionResolution<TPayload> =>
          value !== null,
      )
      .sort((left, right) => compareRuntimeExtensions(left.item, right.item));

    const failures = resolved.filter(
      (entry): entry is FailedRenderableUiExtension =>
        entry.status === "failed",
    );
    const loaded = resolved.filter(
      (entry): entry is ResolvedRenderableUiExtension<TPayload> =>
        entry.status === "loaded",
    );

    this.#options.observer?.emit({
      level: failures.length > 0 ? "warning" : "info",
      area: "ui_extension",
      action: "resolve_renderable",
      status: "completed",
      message: `Resolved ${loaded.length} renderable extension(s) with ${failures.length} isolated failure(s) for ${request.surface}:${request.surfaceKey}:${request.point}.`,
      targetPluginIdentifier: this.#options.targetPluginIdentifier,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      point: request.point,
      routePath: this.routePath,
      details: {
        resolvedExtensionIds: loaded.map((entry) => entry.item.id),
        failedExtensionIds: failures.map((entry) => entry.item.id),
      },
    });

    return resolved;
  }

  /**
   * Resolve and flatten structured contributions for one surface point.
   *
   * @param request Request payload/options for this operation.
   * @returns Result returned by resolveContributions.
   */
  async resolveContributions<TContribution, TPayload = unknown>(request: {
    surface: ExtensionSurface;
    surfaceKey: string;
    point: string;
    renderErrorPolicy?: "isolate" | "bubble";
    instanceKey?: string;
    extensionContext?: unknown;
    payload?: TPayload;
    signal?: AbortSignal;
  }): Promise<UiResolvedContribution<TContribution>[]> {
    const matches = this.matching(
      request.surface,
      request.surfaceKey,
      request.point,
    );

    if (matches.length === 0) {
      return [];
    }
    assertNotAborted(request.signal);
    const results = await Promise.all(
      matches.map(
        async (item): Promise<UiResolvedContribution<TContribution> | null> => {
          try {
            const sourceContext = this.#options.resolveContext(item);

            await sourceContext.i18n?.ensureReady(request.signal);

            const loaded = await this.#loadModule(item);
            assertNotAborted(request.signal);
            const candidate = pickExtensionCandidate(loaded);

            if (
              !candidate ||
              typeof candidate !== "object" ||
              typeof (candidate as { contribute?: unknown }).contribute !==
                "function"
            ) {
              throw new Error(
                `Structured extension '${item.id}' must export contribute(context).`,
              );
            }

            const module = candidate as StructuredUiExtensionModule<
              TContribution,
              TPayload
            >;
            const renderContext = this.#renderContext(
              sourceContext,
              item,
              request,
            );
            await this.#ensureRegistered(item, module, sourceContext, request);

            if (module.visible && !(await module.visible(renderContext))) {
              this.#options.observer?.emit({
                level: "debug",
                area: "ui_extension",
                action: "visibility",
                status: "skipped",
                message: `Structured extension '${item.id}' is not visible.`,
                pluginIdentifier: item.pluginIdentifier,
                targetPluginIdentifier: item.targetPluginIdentifier,
                extensionId: item.id,
                extensionKind: item.kind,
                surface: request.surface,
                surfaceKey: request.surfaceKey,
                point: request.point,
                routePath: this.routePath,
              });
              return null;
            }

            const order = module.order
              ? await module.order(renderContext)
              : item.order;

            const contributionContext = this.#contributionContext(
              renderContext,
              sourceContext,
            );

            const rawContribution =
              await module.contribute(contributionContext);
            assertNotAborted(request.signal);
            if (isStandardExtensionSurface(request.surface)) {
              const issues = validateStandardContribution(
                request.surface,
                request.point,
                rawContribution,
              );
              if (issues.length > 0) {
                throw new Error(
                  `Structured extension '${item.id}' returned an invalid ${request.surface}:${request.point} contribution: ${issues.join(" ")}`,
                );
              }
            }
            const contribution = wrapContributionRender(
              rawContribution,
              sourceContext,
              item,
              request,
              this.#options.observer,
              this.routePath,
            ) as TContribution;

            return {
              id: item.id,
              extensionKey: item.extensionKey,
              sourcePluginIdentifier: item.pluginIdentifier,
              order,
              label: item.labelKey
                ? (sourceContext.i18n?.t(item.labelKey) ??
                  item.label ??
                  item.labelKey)
                : item.label,
              contribution,
            };
          } catch (error) {
            if (isAbortError(error)) throw error;
            this.#emitUiFailure(item, error, request, "resolve_structured");
            return null;
          }
        },
      ),
    );

    const resolved = results
      .filter(
        (value): value is UiResolvedContribution<TContribution> =>
          value !== null,
      )
      .sort(
        (left, right) =>
          left.order - right.order || left.id.localeCompare(right.id),
      );

    this.#options.observer?.emit({
      level: "info",
      area: "ui_extension",
      action: "resolve_structured",
      status: "completed",
      message: `Resolved ${resolved.length} structured contribution(s) for ${request.surface}:${request.surfaceKey}:${request.point}.`,
      targetPluginIdentifier: this.#options.targetPluginIdentifier,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      point: request.point,
      routePath: this.routePath,
      details: {
        resolvedExtensionIds: resolved.map((entry) => entry.id),
      },
    });

    return resolved;
  }

  async #prepare<TPayload>(
    item: RuntimeUiExtension,
    module: RenderableUiExtensionModule<TPayload>,
    context: PluginRenderContext,
    request: {
      surface: ExtensionSurface;
      surfaceKey: string;
      point: string;
      instanceKey?: string;
      extensionContext?: unknown;
      payload?: TPayload;
      signal?: AbortSignal;
    },
  ): Promise<LoadedRenderableUiExtension<TPayload> | null> {
    const renderContext = this.#renderContext(context, item, request);

    assertNotAborted(request.signal);
    await this.#ensureRegistered(item, module, context, request);
    assertNotAborted(request.signal);

    if (module.visible && !(await module.visible(renderContext))) {
      return null;
    }

    return {
      item,
      module,
      context,
      order: module.order ? await module.order(renderContext) : item.order,
    };
  }

  #contributionContext<TPayload>(
    renderContext: ExtensionRenderContext<TPayload>,
    context: PluginRenderContext,
  ): ExtensionContributionContext<TPayload> {
    return {
      ...renderContext,

      // Use a wrapper rather than passing the method reference directly.
      // This preserves the ScopedI18nApi receiver if t() ever relies on it.
      t: (...args) => context.i18n.t(...args),
    };
  }

  #renderContext<TPayload>(
    context: PluginRenderContext,
    item: RuntimeUiExtension,
    request: {
      surface: ExtensionSurface;
      surfaceKey: string;
      point: string;
      instanceKey?: string;
      extensionContext?: unknown;
      payload?: TPayload;
      signal?: AbortSignal;
    },
  ): ExtensionRenderContext<TPayload> {
    return {
      context,
      extension: item,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      point: request.point,
      instanceKey: request.instanceKey,
      extensionContext: request.extensionContext,
      routePath: this.routePath,
      payload: request.payload,
      signal: lifecycleSignal(request.signal),
    };
  }

  async #loadModule(item: RuntimeUiExtension): Promise<unknown> {
    const startedAt = extensionRuntimeNow();
    const remote = this.#options.resolveRemote(item.pluginIdentifier);

    this.#options.observer?.emit({
      level: "debug",
      area: "federation",
      action: "module_load",
      status: "started",
      message: `Loading '${item.module}'.`,
      pluginIdentifier: item.pluginIdentifier,
      targetPluginIdentifier: item.targetPluginIdentifier,
      extensionId: item.id,
      extensionKind: "ui",
      module: item.module,
      routePath: this.routePath,
      details: { remoteEntry: remote?.entry, remoteName: remote?.name },
    });

    try {
      const loader = this.#options.loadModule ?? loadFederatedModule;
      const value = await loader(
        item.pluginIdentifier,
        item.module,
        remote?.entry,
        remote?.name,
      );

      this.#options.observer?.emit({
        level: "info",
        area: "federation",
        action: "module_load",
        status: "completed",
        message: `Loaded '${item.module}'.`,
        pluginIdentifier: item.pluginIdentifier,
        targetPluginIdentifier: item.targetPluginIdentifier,
        extensionId: item.id,
        extensionKind: "ui",
        module: item.module,
        routePath: this.routePath,
        durationMs: extensionRuntimeNow() - startedAt,
      });

      return value;
    } catch (error) {
      const resolvedError = toFederatedModuleLoadError(error, {
        pluginIdentifier: item.pluginIdentifier,
        module: item.module,
        ...(remote?.entry ? { remoteUrl: remote.entry } : {}),
        ...(remote?.name ? { remoteName: remote.name } : {}),
      });
      this.#options.observer?.emit({
        level: "error",
        area: "federation",
        action: "module_load",
        status: "failed",
        message: resolvedError.message,
        pluginIdentifier: item.pluginIdentifier,
        targetPluginIdentifier: item.targetPluginIdentifier,
        extensionId: item.id,
        extensionKind: "ui",
        module: item.module,
        routePath: this.routePath,
        durationMs: extensionRuntimeNow() - startedAt,
        details: {
          code: resolvedError.code,
          retryable: resolvedError.retryable,
        },
      });
      throw resolvedError;
    }
  }

  #emitUiFailure(
    item: RuntimeUiExtension,
    error: unknown,
    request: {
      surface: ExtensionSurface;
      surfaceKey: string;
      point: string;
    },
    action: string,
  ): void {
    this.#options.observer?.emit({
      level: "error",
      area: "ui_extension",
      action,
      status: "failed",
      message: extensionErrorMessage(error),
      pluginIdentifier: item.pluginIdentifier,
      targetPluginIdentifier: item.targetPluginIdentifier,
      extensionId: item.id,
      extensionKind: item.kind,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      point: request.point,
      module: item.module,
      routePath: this.routePath,
    });
  }

  async #safeLifecycle(
    item: RuntimeUiExtension,
    action: string,
    callback: () => void | Promise<void> | undefined,
  ): Promise<void> {
    try {
      await callback();
    } catch (error) {
      this.#options.observer?.emit({
        level: "error",
        area: "ui_extension",
        action,
        status: "failed",
        message: extensionErrorMessage(error),
        pluginIdentifier: item.pluginIdentifier,
        targetPluginIdentifier: item.targetPluginIdentifier,
        extensionId: item.id,
        extensionKind: item.kind,
        module: item.module,
        routePath: this.routePath,
      });
      throw error;
    }
  }
}

function wrapContributionRender(
  value: unknown,
  context: PluginRenderContext,
  item: RuntimeUiExtension,
  request: {
    surface: ExtensionSurface;
    surfaceKey: string;
    point: string;
    renderErrorPolicy?: "isolate" | "bubble";
    instanceKey?: string;
    extensionContext?: unknown;
  },
  observer: PluginRuntimeObserver | null | undefined,
  routePath: string | null | undefined,
): unknown {
  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  const runtime = createPluginRuntime(context);
  const wrapped: Record<string, unknown> = { ...record };

  for (const key of ["render", "renderCell"] as const) {
    const candidate = record[key];

    if (typeof candidate !== "function") {
      continue;
    }

    const render = candidate as (...args: unknown[]) => React.ReactNode;
    wrapped[key] = (...args: unknown[]) =>
      request.renderErrorPolicy === "bubble" ? (
        <PluginRuntimeProvider value={runtime}>
          {render(...args)}
        </PluginRuntimeProvider>
      ) : (
        <ExtensionBoundary
          resetKey={`${item.id}:${request.surface}:${request.surfaceKey}:${request.point}:${request.instanceKey ?? ""}:${key}`}
          onError={(error: Error) => {
            const wrappedError = toUiExtensionRuntimeError(
              item,
              error,
              "render",
            );
            observer?.emit({
              level: "error",
              area: "ui_extension",
              action: "structured_render",
              status: "failed",
              message: wrappedError.message,
              pluginIdentifier: item.pluginIdentifier,
              targetPluginIdentifier: item.targetPluginIdentifier,
              extensionId: item.id,
              extensionKind: item.kind,
              surface: request.surface,
              surfaceKey: request.surfaceKey,
              point: request.point,
              module: item.module,
              routePath,
              details: {
                renderMember: key,
                code: wrappedError.code,
                ...(request.instanceKey
                  ? { instanceKey: request.instanceKey }
                  : {}),
              },
            });
          }}
          fallback={({ error }: { error: Error }) => (
            <span role="alert" data-extension-fallback="true">
              {error.message}
            </span>
          )}
        >
          <PluginRuntimeProvider value={runtime}>
            {render(...args)}
          </PluginRuntimeProvider>
        </ExtensionBoundary>
      );
  }

  return wrapped;
}

function isAbortError(value: unknown): boolean {
  return value instanceof DOMException
    ? value.name === "AbortError"
    : value instanceof Error && value.name === "AbortError";
}

function assertNotAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The extension resolution was aborted.", "AbortError");
}

const neverAbortedSignal = new AbortController().signal;
function lifecycleSignal(signal?: AbortSignal): AbortSignal {
  return signal ?? neverAbortedSignal;
}
