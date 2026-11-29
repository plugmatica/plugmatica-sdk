import type {
  ExtensionSurface,
  OperationExtensionPhase,
  RuntimeEventHandlerExtension,
  RuntimeOperationHookExtension,
  RuntimeProviderExtension,
} from "@plugmatica/core-sdk";
import { UiExtensionValidationError } from "@plugmatica/ui-kit";
import type { UiExtensionOperationResult } from "@plugmatica/ui-kit/host";

import type { ExtensionIndexReadOnly } from "./ExtensionIndex";
import {
  extensionErrorMessage,
  extensionRuntimeNow,
  pickExtensionCandidate,
} from "./extensionRuntimePrimitives";
import type { PluginRuntimeObserver } from "./hostObserver";
import type {
  FederatedModuleLoader,
  FederatedRemoteDescriptor,
} from "./hostTypes";
import { toFederatedModuleLoadError } from "./runtimeErrors";
import type {
  EventHandlerModule,
  OperationHookContext,
  OperationHookModule,
  PluginRenderContext,
  ProviderModule,
} from "./types";
import { loadFederatedModule } from "./useFederatedPlugin";

/**
 * Host dependencies required to execute operation hooks, event handlers and providers.
 */
export type ExtensionExecutionRuntimeOptions = {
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
   * Load one exposed module from a resolved federated remote.
   *
   * @param pluginIdentifier Plugin identifier to resolve/load.
   * @param module Module Federation expose name.
   * @param remoteUrl Optional explicit remote entry URL.
   * @param remoteName Optional explicit Module Federation remote name.
   * @returns Result returned by loadModule.
   */
  loadModule?: FederatedModuleLoader;
  /**
   * Build the scoped plugin render context for one extension descriptor.
   *
   * @param item Runtime extension descriptor being resolved/executed.
   * @returns Result returned by resolveContext.
   */
  resolveContext(
    item:
      | RuntimeOperationHookExtension
      | RuntimeEventHandlerExtension
      | RuntimeProviderExtension,
  ): PluginRenderContext;
};

type LoadedHook = {
  item: RuntimeOperationHookExtension;
  module: OperationHookModule<any, any>;
  context: PluginRenderContext;
};

/**
 * Host runtime that loads and executes non-UI extension modules against an extension index.
 */
export class ExtensionExecutionRuntime {
  readonly #options: ExtensionExecutionRuntimeOptions;

  constructor(options: ExtensionExecutionRuntimeOptions) {
    this.#options = options;
  }

  /**
   * Execute one host operation through matched operation hooks.
   *
   * @param request Request payload/options for this operation.
   * @returns Result returned by runOperation.
   */
  async runOperation<TPayload, TResult>(request: {
    surface: ExtensionSurface;
    surfaceKey: string;
    instanceKey?: string;
    extensionContext?: unknown;
    operation: string;
    payload: TPayload;
    execute(payload: TPayload): TResult | Promise<TResult>;
    signal?: AbortSignal;
  }): Promise<UiExtensionOperationResult<TResult>> {
    assertNotAborted(request.signal);

    // Owner-only operations are the common case. Avoid correlation ids, hook
    // loading, diagnostics and additional promise work when the immutable index
    // proves there is nothing to execute around the owner operation.
    if (
      this.#options.extensionIndex.operationHooks(
        this.#options.targetPluginIdentifier,
        request.surface,
        request.surfaceKey,
        request.operation,
      ).length === 0
    ) {
      return {
        status: "completed",
        execution: "owner",
        result: await request.execute(request.payload),
      };
    }

    const correlationId = createCorrelationId("operation");
    const startedAt = extensionRuntimeNow();
    const hooks = await this.#loadHooks(
      request.surface,
      request.surfaceKey,
      request.operation,
      correlationId,
      request.signal,
    );
    let payload = request.payload;
    let result: TResult | undefined;
    let executionError: unknown;
    const operationTarget = {
      targetPluginIdentifier: this.#options.targetPluginIdentifier,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      instanceKey: request.instanceKey,
      operation: request.operation,
      correlationId,
    };

    this.#emit({
      level: "debug",
      area: "operation_hook",
      action: "operation",
      status: "started",
      message: `Started ${request.surface}:${request.surfaceKey}:${request.operation}.`,
      ...operationTarget,
      details: {
        hookCount: hooks.length,
        ...(request.extensionContext !== undefined
          ? { extensionContext: request.extensionContext }
          : {}),
      },
    });

    try {
      for (const hook of hooks) {
        assertNotAborted(request.signal);

        if (hook.item.phases.includes("before") && hook.module.normalize) {
          payload = await this.#runHookPhase(
            hook,
            "before",
            "normalize",
            correlationId,
            () =>
              hook.module.normalize!(
                this.#hookContext(hook, "before", request, payload, result),
              ),
          );
        }
      }

      const issues: Array<{
        field: string;
        message: string;
        code?: string;
      }> = [];

      for (const hook of hooks) {
        assertNotAborted(request.signal);

        if (hook.item.phases.includes("before") && hook.module.validate) {
          const next = await this.#runHookPhase(
            hook,
            "before",
            "validate",
            correlationId,
            () =>
              hook.module.validate!(
                this.#hookContext(hook, "before", request, payload, result),
              ),
          );

          if (next) {
            issues.push(...next);
          }
        }
      }

      if (issues.length > 0) {
        throw new UiExtensionValidationError(issues);
      }

      let execution: "owner" | "replacement" | "none" = "owner";
      let cancelled = false;

      for (const hook of hooks) {
        assertNotAborted(request.signal);

        if (!hook.item.phases.includes("before") || !hook.module.before) {
          continue;
        }

        const decision = await this.#runHookPhase(
          hook,
          "before",
          "before",
          correlationId,
          () =>
            hook.module.before!(
              this.#hookContext(hook, "before", request, payload, result),
            ),
        );

        if (decision.kind === "continue") {
          if (decision.payload !== undefined)
            payload = decision.payload as TPayload;
          continue;
        }
        if (decision.kind === "cancel") {
          result = decision.result as TResult | undefined;
          execution = "none";
          cancelled = true;
          break;
        }
        result = decision.result as TResult;
        execution = "replacement";
        break;
      }

      if (!cancelled && execution === "owner") {
        assertNotAborted(request.signal);
        result = await request.execute(payload);
      }

      if (!cancelled)
        for (const hook of [...hooks].reverse()) {
          assertNotAborted(request.signal);

          if (!hook.item.phases.includes("after") || !hook.module.after) {
            continue;
          }

          const next = await this.#runHookPhase(
            hook,
            "after",
            "after",
            correlationId,
            () =>
              hook.module.after!(
                this.#hookContext(hook, "after", request, payload, result),
              ),
          );

          if (next !== undefined) {
            result = next as TResult;
          }
        }

      this.#emit({
        level: "info",
        area: "operation_hook",
        action: "operation",
        status: "completed",
        message: `Completed ${request.surface}:${request.surfaceKey}:${request.operation}.`,
        ...operationTarget,
        durationMs: extensionRuntimeNow() - startedAt,
        details: { hookCount: hooks.length },
      });

      return {
        status: cancelled ? "cancelled" : "completed",
        execution,
        result,
      } as const;
    } catch (error) {
      executionError = error;

      for (const hook of [...hooks].reverse()) {
        if (!hook.item.phases.includes("error") || !hook.module.error) {
          continue;
        }

        await this.#safeHook(hook, "error", correlationId, () =>
          hook.module.error!(
            this.#hookContext(hook, "error", request, payload, result, error),
          ),
        );
      }

      this.#emit({
        level: "error",
        area: "operation_hook",
        action: "operation",
        status: "failed",
        message: extensionErrorMessage(error),
        ...operationTarget,
        durationMs: extensionRuntimeNow() - startedAt,
        details: { hookCount: hooks.length },
      });

      throw error;
    } finally {
      for (const hook of [...hooks].reverse()) {
        if (!hook.item.phases.includes("finally") || !hook.module.finally) {
          continue;
        }

        await this.#safeHook(hook, "finally", correlationId, () =>
          hook.module.finally!(
            this.#hookContext(
              hook,
              "finally",
              request,
              payload,
              result,
              executionError,
            ),
          ),
        );
      }
    }
  }

  /**
   * Emit one event through all matched event handlers.
   *
   * @param request Request payload/options for this operation.
   * @returns Completes when the operation finishes.
   */
  async emitEvent<TPayload>(request: {
    event: string;
    payload: TPayload;
    signal?: AbortSignal;
  }): Promise<void> {
    await this.#dispatchIndexed<TPayload, never>(
      "event",
      request.event,
      request.payload,
      request.signal,
    );
  }

  /**
   * Resolve values from all providers matching one provider request.
   *
   * @param request Request payload/options for this operation.
   * @returns Result returned by resolveProviders.
   */
  async resolveProviders<TRequest, TValue>(request: {
    provider: string;
    request: TRequest;
    signal?: AbortSignal;
  }): Promise<TValue[]> {
    return this.#dispatchIndexed<TRequest, TValue>(
      "provider",
      request.provider,
      request.request,
      request.signal,
    );
  }

  /**
   * Events and providers share indexed dispatch, loading and failure isolation.
   * Their distinct invocation contracts and observer fields remain explicit.
   */
  async #dispatchIndexed<TPayload, TValue>(
    kind: "event" | "provider",
    name: string,
    payload: TPayload,
    signal?: AbortSignal,
  ): Promise<TValue[]> {
    assertNotAborted(signal);
    const isEvent = kind === "event";
    const items = isEvent
      ? this.#options.extensionIndex.events(
          this.#options.targetPluginIdentifier,
          name,
        )
      : this.#options.extensionIndex.providers(
          this.#options.targetPluginIdentifier,
          name,
        );
    if (items.length === 0) return [];

    const correlationId = createCorrelationId(kind);
    const area = isEvent ? "event_handler" : "provider";
    const target = isEvent ? { event: name } : { provider: name };
    this.#emit({
      level: "debug",
      area,
      action: isEvent ? "event_dispatch" : "provider_resolution",
      status: "started",
      message: isEvent
        ? `Dispatching '${name}' to ${items.length} handler(s).`
        : `Resolving '${name}' from ${items.length} provider(s).`,
      targetPluginIdentifier: this.#options.targetPluginIdentifier,
      ...target,
      correlationId,
      details: isEvent
        ? { handlerCount: items.length }
        : { providerCount: items.length },
    });

    const values: TValue[] = [];
    for (const item of items) {
      assertNotAborted(signal);
      const startedAt = extensionRuntimeNow();

      try {
        const context = this.#options.resolveContext(item);
        await context.i18n?.ensureReady(signal);
        const candidate = pickExtensionCandidate(
          await this.#load(item.pluginIdentifier, item.module),
        );

        if (isEvent) {
          const handler = candidate as EventHandlerModule<TPayload>;
          if (!handler || typeof handler.handle !== "function") {
            throw new Error(
              `Event handler '${item.id}' must export handle(context).`,
            );
          }
          await handler.handle({
            context,
            extension: item as RuntimeEventHandlerExtension,
            event: name,
            payload,
            signal,
          });
        } else {
          const provider = candidate as ProviderModule<TPayload, TValue>;
          if (!provider || typeof provider.provide !== "function") {
            throw new Error(
              `Provider '${item.id}' must export provide(context).`,
            );
          }
          values.push(
            await provider.provide({
              context,
              extension: item as RuntimeProviderExtension,
              provider: name,
              request: payload,
              signal,
            }),
          );
        }

        this.#emit({
          level: "info",
          area,
          action: isEvent ? "handler" : "provider",
          status: "completed",
          message: isEvent
            ? `Handled '${name}' with '${item.id}'.`
            : `Resolved '${name}' with '${item.id}'.`,
          pluginIdentifier: item.pluginIdentifier,
          targetPluginIdentifier: item.targetPluginIdentifier,
          extensionId: item.id,
          extensionKind: item.kind,
          ...target,
          module: item.module,
          correlationId,
          durationMs: extensionRuntimeNow() - startedAt,
        });
      } catch (error) {
        this.#emitFailure(area, item, error, {
          ...target,
          correlationId,
          durationMs: extensionRuntimeNow() - startedAt,
        });
      }
    }

    return values;
  }

  async #loadHooks(
    surface: ExtensionSurface,
    surfaceKey: string,
    operation: string,
    correlationId: string,
    signal?: AbortSignal,
  ): Promise<LoadedHook[]> {
    const items = this.#options.extensionIndex.operationHooks(
      this.#options.targetPluginIdentifier,
      surface,
      surfaceKey,
      operation,
    );

    return Promise.all(
      items.map(async (item) => {
        const startedAt = extensionRuntimeNow();

        try {
          const context = this.#options.resolveContext(item);
          await context.i18n?.ensureReady(signal);

          const candidate = pickExtensionCandidate(
            await this.#load(item.pluginIdentifier, item.module),
          );

          if (!candidate || typeof candidate !== "object") {
            throw new Error(
              `Operation hook '${item.id}' did not export an object.`,
            );
          }

          this.#emit({
            level: "debug",
            area: "operation_hook",
            action: "hook_load",
            status: "completed",
            message: `Loaded operation hook '${item.id}'.`,
            pluginIdentifier: item.pluginIdentifier,
            targetPluginIdentifier: item.targetPluginIdentifier,
            extensionId: item.id,
            extensionKind: item.kind,
            surface,
            surfaceKey,
            operation,
            module: item.module,
            correlationId,
            durationMs: extensionRuntimeNow() - startedAt,
          });

          return {
            item,
            module: candidate as OperationHookModule<any, any>,
            context,
          };
        } catch (error) {
          this.#emitFailure("operation_hook", item, error, {
            phase: "load",
            surface,
            surfaceKey,
            operation,
            correlationId,
          });
          throw error;
        }
      }),
    );
  }

  #hookContext<TPayload, TResult>(
    hook: LoadedHook,
    phase: OperationExtensionPhase,
    request: {
      surface: ExtensionSurface;
      surfaceKey: string;
      instanceKey?: string;
      extensionContext?: unknown;
      operation: string;
      signal?: AbortSignal;
    },
    payload: TPayload,
    result?: TResult,
    error?: unknown,
  ): OperationHookContext<TPayload, TResult> {
    return {
      context: hook.context,
      extension: hook.item,
      surface: request.surface,
      surfaceKey: request.surfaceKey,
      instanceKey: request.instanceKey,
      extensionContext: request.extensionContext,
      operation: request.operation,
      phase,
      payload,
      result,
      error,
      signal: request.signal,
    };
  }

  async #runHookPhase<TValue>(
    hook: LoadedHook,
    phase: OperationExtensionPhase,
    action: string,
    correlationId: string,
    callback: () => TValue | Promise<TValue>,
  ): Promise<TValue> {
    const startedAt = extensionRuntimeNow();
    const hookTarget = {
      pluginIdentifier: hook.item.pluginIdentifier,
      targetPluginIdentifier: hook.item.targetPluginIdentifier,
      extensionId: hook.item.id,
      extensionKind: hook.item.kind,
      surface: hook.item.target.surface,
      surfaceKey: hook.item.target.key,
      operation: hook.item.target.operation,
      phase,
      module: hook.item.module,
      correlationId,
    };

    this.#emit({
      level: "debug",
      area: "operation_hook",
      action,
      status: "started",
      message: `Running ${action} for '${hook.item.id}'.`,
      ...hookTarget,
    });

    try {
      const value = await callback();

      this.#emit({
        level: "debug",
        area: "operation_hook",
        action,
        status: "completed",
        message: `Completed ${action} for '${hook.item.id}'.`,
        ...hookTarget,
        durationMs: extensionRuntimeNow() - startedAt,
      });

      return value;
    } catch (error) {
      this.#emitFailure("operation_hook", hook.item, error, {
        phase,
        action,
        correlationId,
        durationMs: extensionRuntimeNow() - startedAt,
      });
      throw error;
    }
  }

  async #safeHook(
    hook: LoadedHook,
    phase: OperationExtensionPhase,
    correlationId: string,
    callback: () => void | Promise<void>,
  ): Promise<void> {
    try {
      await this.#runHookPhase(hook, phase, phase, correlationId, callback);
    } catch {
      // Error/finally hook failures are isolated. The primary operation error
      // remains authoritative and has already been reported by #runHookPhase.
    }
  }

  async #load(pluginIdentifier: string, module: string): Promise<unknown> {
    const remote = this.#options.resolveRemote(pluginIdentifier);
    const loader = this.#options.loadModule ?? loadFederatedModule;
    try {
      return await loader(
        pluginIdentifier,
        module,
        remote?.entry,
        remote?.name,
      );
    } catch (error) {
      throw toFederatedModuleLoadError(error, {
        pluginIdentifier,
        module,
        ...(remote?.entry ? { remoteUrl: remote.entry } : {}),
        ...(remote?.name ? { remoteName: remote.name } : {}),
      });
    }
  }

  #emitFailure(
    area: "operation_hook" | "event_handler" | "provider",
    item:
      | RuntimeOperationHookExtension
      | RuntimeEventHandlerExtension
      | RuntimeProviderExtension,
    error: unknown,
    details: Record<string, unknown>,
  ): void {
    this.#emit({
      level: "error",
      area,
      action: "execution",
      status: "failed",
      message: extensionErrorMessage(error),
      pluginIdentifier: item.pluginIdentifier,
      targetPluginIdentifier: item.targetPluginIdentifier,
      extensionId: item.id,
      extensionKind: item.kind,
      module: item.module,
      details,
    });
  }

  #emit(
    event: Parameters<NonNullable<PluginRuntimeObserver>["emit"]>[0],
  ): void {
    this.#options.observer?.emit(event);
  }
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The operation was aborted.", "AbortError");
  }
}

function createCorrelationId(prefix: string): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}:${id}`;
}
