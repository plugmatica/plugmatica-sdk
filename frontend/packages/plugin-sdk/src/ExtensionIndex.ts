import type {
  ExtensionSurface,
  RuntimeEventHandlerExtension,
  RuntimeExtension,
  RuntimeOperationHookExtension,
  RuntimeProviderExtension,
  RuntimeUiExtension,
} from "@plugmatica/core-sdk";

/**
 * Counts describing the immutable runtime extension index.
 */
export type ExtensionIndexStats = Readonly<{
  total: number;
  ui: number;
  operationHooks: number;
  events: number;
  providers: number;
  uiBuckets: number;
  operationBuckets: number;
  eventBuckets: number;
  providerBuckets: number;
}>;

/**
 * Read-only query surface shared by the runtime and developer tooling.
 * Bucket internals are intentionally not exposed so bootstrap refresh can
 * replace the complete index atomically instead of supporting mutation.
 */
export interface ExtensionIndexReadOnly {
  /**
   * Stats associated with this extension index read only.
   */
  readonly stats: ExtensionIndexStats;
  /**
   * Return every indexed runtime extension in deterministic order.
   */
  readonly all: readonly RuntimeExtension[];

  /**
   * Ui associated with this extension index read only.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @param point Extension point within the surface.
   * @returns Result returned by ui.
   */
  ui(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
    point: string,
  ): readonly RuntimeUiExtension[];

  /**
   * Operation hooks associated with this extension index read only.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @param operation Operation contract name.
   * @returns Result returned by operationHooks.
   */
  operationHooks(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
    operation: string,
  ): readonly RuntimeOperationHookExtension[];

  /**
   * Events associated with this extension index read only.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param event Event contract name.
   * @returns Result returned by events.
   */
  events(
    targetPluginIdentifier: string,
    event: string,
  ): readonly RuntimeEventHandlerExtension[];

  /**
   * Providers associated with this extension index read only.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param provider Provider contract name.
   * @returns Result returned by providers.
   */
  providers(
    targetPluginIdentifier: string,
    provider: string,
  ): readonly RuntimeProviderExtension[];

  /** All UI contributions targeting a mounted surface, regardless of point. */
  /**
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @returns Result returned by uiForSurface.
   */
  uiForSurface(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
  ): readonly RuntimeUiExtension[];

  /** All operation hooks targeting a mounted surface, regardless of operation. */
  /**
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @returns Result returned by operationHooksForSurface.
   */
  operationHooksForSurface(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
  ): readonly RuntimeOperationHookExtension[];
}

type MutableBuckets<T extends RuntimeExtension> = Map<string, T[]>;
type FrozenBuckets<T extends RuntimeExtension> = Map<string, readonly T[]>;

const EMPTY_UI = Object.freeze([]) as readonly RuntimeUiExtension[];
const EMPTY_OPERATION_HOOKS = Object.freeze(
  [],
) as readonly RuntimeOperationHookExtension[];
const EMPTY_EVENTS = Object.freeze(
  [],
) as readonly RuntimeEventHandlerExtension[];
const EMPTY_PROVIDERS = Object.freeze(
  [],
) as readonly RuntimeProviderExtension[];

/**
 * Indexed view of normalized runtime extension descriptors used by host resolution.
 */
export class ExtensionIndex implements ExtensionIndexReadOnly {
  readonly #ui: FrozenBuckets<RuntimeUiExtension>;
  readonly #uiBySurface: FrozenBuckets<RuntimeUiExtension>;
  readonly #operationHooks: FrozenBuckets<RuntimeOperationHookExtension>;
  readonly #operationHooksBySurface: FrozenBuckets<RuntimeOperationHookExtension>;
  readonly #events: FrozenBuckets<RuntimeEventHandlerExtension>;
  readonly #providers: FrozenBuckets<RuntimeProviderExtension>;

  /**
   * Return every indexed extension in deterministic order.
   */
  readonly all: readonly RuntimeExtension[];
  /**
   * Return counts for the indexed extension set.
   */
  readonly stats: ExtensionIndexStats;

  constructor(extensions: readonly RuntimeExtension[]) {
    const ui = new Map<string, RuntimeUiExtension[]>();
    const uiBySurface = new Map<string, RuntimeUiExtension[]>();
    const operationHooks = new Map<string, RuntimeOperationHookExtension[]>();
    const operationHooksBySurface = new Map<
      string,
      RuntimeOperationHookExtension[]
    >();
    const events = new Map<string, RuntimeEventHandlerExtension[]>();
    const providers = new Map<string, RuntimeProviderExtension[]>();

    let uiCount = 0;
    let operationHookCount = 0;
    let eventCount = 0;
    let providerCount = 0;

    for (const extension of extensions) {
      switch (extension.kind) {
        case "ui": {
          uiCount += 1;
          addBucket(
            ui,
            uiTargetKey(
              extension.targetPluginIdentifier,
              extension.target.surface,
              extension.target.key,
              extension.target.point,
            ),
            extension,
          );
          addBucket(
            uiBySurface,
            surfaceTargetKey(
              extension.targetPluginIdentifier,
              extension.target.surface,
              extension.target.key,
            ),
            extension,
          );
          break;
        }
        case "operation_hook": {
          operationHookCount += 1;
          addBucket(
            operationHooks,
            operationTargetKey(
              extension.targetPluginIdentifier,
              extension.target.surface,
              extension.target.key,
              extension.target.operation,
            ),
            extension,
          );
          addBucket(
            operationHooksBySurface,
            surfaceTargetKey(
              extension.targetPluginIdentifier,
              extension.target.surface,
              extension.target.key,
            ),
            extension,
          );
          break;
        }
        case "event_handler": {
          eventCount += 1;
          addBucket(
            events,
            namedTargetKey(
              extension.targetPluginIdentifier,
              extension.target.event,
            ),
            extension,
          );
          break;
        }
        case "provider": {
          providerCount += 1;
          addBucket(
            providers,
            namedTargetKey(
              extension.targetPluginIdentifier,
              extension.target.provider,
            ),
            extension,
          );
          break;
        }
      }
    }

    this.#ui = freezeBuckets(ui);
    this.#uiBySurface = freezeBuckets(uiBySurface);
    this.#operationHooks = freezeBuckets(operationHooks);
    this.#operationHooksBySurface = freezeBuckets(operationHooksBySurface);
    this.#events = freezeBuckets(events);
    this.#providers = freezeBuckets(providers);

    this.all = Object.freeze([...extensions].sort(compareExtensions));
    this.stats = Object.freeze({
      total: extensions.length,
      ui: uiCount,
      operationHooks: operationHookCount,
      events: eventCount,
      providers: providerCount,
      uiBuckets: this.#ui.size,
      operationBuckets: this.#operationHooks.size,
      eventBuckets: this.#events.size,
      providerBuckets: this.#providers.size,
    });
  }

  /**
   * Return UI extensions matching a target plugin/surface/key/point.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Semantic UI extension surface.
   * @param surfaceKey Stable semantic surface key.
   * @param point Extension point within the surface.
   * @returns Result returned by ui.
   */
  ui(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
    point: string,
  ): readonly RuntimeUiExtension[] {
    return (
      this.#ui.get(
        uiTargetKey(targetPluginIdentifier, surface, surfaceKey, point),
      ) ?? EMPTY_UI
    );
  }

  /**
   * Return operation hooks matching a target operation.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @param operation Operation contract name.
   * @returns Result returned by operationHooks.
   */
  operationHooks(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
    operation: string,
  ): readonly RuntimeOperationHookExtension[] {
    return (
      this.#operationHooks.get(
        operationTargetKey(
          targetPluginIdentifier,
          surface,
          surfaceKey,
          operation,
        ),
      ) ?? EMPTY_OPERATION_HOOKS
    );
  }

  /**
   * Return event handlers matching a target event.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param event Event contract name.
   * @returns Result returned by events.
   */
  events(
    targetPluginIdentifier: string,
    event: string,
  ): readonly RuntimeEventHandlerExtension[] {
    return (
      this.#events.get(namedTargetKey(targetPluginIdentifier, event)) ??
      EMPTY_EVENTS
    );
  }

  /**
   * Return providers matching a target provider contract.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param provider Provider contract name.
   * @returns Result returned by providers.
   */
  providers(
    targetPluginIdentifier: string,
    provider: string,
  ): readonly RuntimeProviderExtension[] {
    return (
      this.#providers.get(namedTargetKey(targetPluginIdentifier, provider)) ??
      EMPTY_PROVIDERS
    );
  }

  /**
   * Return all UI extensions registered for one semantic surface instance.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @returns Result returned by uiForSurface.
   */
  uiForSurface(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
  ): readonly RuntimeUiExtension[] {
    return (
      this.#uiBySurface.get(
        surfaceTargetKey(targetPluginIdentifier, surface, surfaceKey),
      ) ?? EMPTY_UI
    );
  }

  /**
   * Return all operation hooks registered for one semantic surface.
   *
   * @param targetPluginIdentifier Identifier of the plugin owning the target surface.
   * @param surface Extension surface to query.
   * @param surfaceKey Stable semantic key for the target surface.
   * @returns Result returned by operationHooksForSurface.
   */
  operationHooksForSurface(
    targetPluginIdentifier: string,
    surface: ExtensionSurface,
    surfaceKey: string,
  ): readonly RuntimeOperationHookExtension[] {
    return (
      this.#operationHooksBySurface.get(
        surfaceTargetKey(targetPluginIdentifier, surface, surfaceKey),
      ) ?? EMPTY_OPERATION_HOOKS
    );
  }
}

/**
 * Create an immutable query index from normalized runtime extension descriptors.
 *
 * @param extensions Normalized runtime extension descriptors to index.
 * @returns Result returned by createExtensionIndex.
 */
export function createExtensionIndex(
  extensions: readonly RuntimeExtension[],
): ExtensionIndexReadOnly {
  return new ExtensionIndex(extensions);
}

/** Canonical deterministic ordering used by every extension bucket. */
/**
 * @param left Left extension descriptor to compare.
 * @param right Right extension descriptor to compare.
 * @returns Result returned by compareRuntimeExtensions.
 */
export function compareRuntimeExtensions(
  left: Pick<RuntimeExtension, "order" | "id">,
  right: Pick<RuntimeExtension, "order" | "id">,
): number {
  return left.order - right.order || left.id.localeCompare(right.id);
}

/**
 * Canonical target equivalence encoding. Length-prefixing avoids delimiter
 * collisions while keeping key construction allocation small and predictable.
 */
/**
 * @param value Input value to normalize/convert.
 * @returns Result returned by extensionTargetPart.
 */
export function extensionTargetPart(value: string): string {
  return `${value.length}:${value}`;
}

function surfaceTargetKey(
  targetPluginIdentifier: string,
  surface: ExtensionSurface,
  surfaceKey: string,
): string {
  return joinTarget(targetPluginIdentifier, surface, surfaceKey);
}

function uiTargetKey(
  targetPluginIdentifier: string,
  surface: ExtensionSurface,
  surfaceKey: string,
  point: string,
): string {
  return joinTarget(targetPluginIdentifier, surface, surfaceKey, point);
}

function operationTargetKey(
  targetPluginIdentifier: string,
  surface: ExtensionSurface,
  surfaceKey: string,
  operation: string,
): string {
  return joinTarget(targetPluginIdentifier, surface, surfaceKey, operation);
}

function namedTargetKey(targetPluginIdentifier: string, name: string): string {
  return joinTarget(targetPluginIdentifier, name);
}

function joinTarget(...parts: readonly string[]): string {
  return parts.map(extensionTargetPart).join("");
}

function addBucket<T extends RuntimeExtension>(
  buckets: MutableBuckets<T>,
  key: string,
  extension: T,
): void {
  const existing = buckets.get(key);
  if (existing) {
    existing.push(extension);
  } else {
    buckets.set(key, [extension]);
  }
}

function freezeBuckets<T extends RuntimeExtension>(
  buckets: MutableBuckets<T>,
): FrozenBuckets<T> {
  const result = new Map<string, readonly T[]>();
  for (const [key, values] of buckets) {
    result.set(key, Object.freeze(values.sort(compareExtensions)));
  }
  return result;
}

function compareExtensions(
  left: Pick<RuntimeExtension, "order" | "id">,
  right: Pick<RuntimeExtension, "order" | "id">,
): number {
  return compareRuntimeExtensions(left, right);
}
