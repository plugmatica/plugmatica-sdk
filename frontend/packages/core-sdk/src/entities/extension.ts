import type {
  ExtensionContractRequirement,
  ExtensionSurface,
  OperationExtensionPhase,
  PluginKey,
} from "@plugmatica/semantic-contracts";

/**
 * Fields shared by every resolved runtime extension contribution.
 * @category Extension contracts
 */
export type RuntimeExtensionCommon = {
  /** Runtime-only identifier of the resolved contribution instance. */
  id: string;

  /** Plugin that authored the contribution. */
  pluginIdentifier: PluginKey;
  /** Version of the contributing plugin. */
  pluginVersion: string;

  /** Plugin that owns the target contract. */
  targetPluginIdentifier: PluginKey;
  /** Stable key of the authored contribution. */
  extensionKey: string;

  /** Module exported by the contributing plugin. */
  module: string;
  /** Relative contribution order used by the runtime. */
  order: number;

  /** Contract requirement declared by the contribution. */
  contract: ExtensionContractRequirement;

  /** Optional human-readable contribution label. */
  label?: string | null;
  /** Optional localization key for the contribution label. */
  labelKey?: string | null;
  /** Optional authorization scope required to expose the contribution. */
  requiredScope?: string | null;
  /** Optional contribution metadata retained for runtime/tooling use. */
  metadata?: Record<string, unknown> | null;
};

/**
 * Resolved runtime representation of a UI extension contribution.
 * @category Extension contracts
 */
export type RuntimeUiExtension = RuntimeExtensionCommon & {
  /** Discriminator describing the kind of runtime ui extension. */
  kind: "ui";

  /** Target contract addressed by this runtime ui extension. */
  target: {
    surface: ExtensionSurface;
    key: string;
    point: string;
  };
};

/**
 * Resolved runtime representation of an operation-hook extension.
 * @category Extension contracts
 */
export type RuntimeOperationHookExtension = RuntimeExtensionCommon & {
  /** Discriminator describing the kind of runtime operation hook extension. */
  kind: "operation_hook";

  /** Target contract addressed by this runtime operation hook extension. */
  target: {
    surface: ExtensionSurface;
    key: string;
    operation: string;
  };

  /** Operation phases in which this runtime operation hook extension executes. */
  phases: OperationExtensionPhase[];
};

/**
 * Resolved runtime representation of an event-handler extension.
 * @category Extension contracts
 */
export type RuntimeEventHandlerExtension = RuntimeExtensionCommon & {
  /** Discriminator describing the kind of runtime event handler extension. */
  kind: "event_handler";

  /** Target contract addressed by this runtime event handler extension. */
  target: {
    event: string;
  };
};

/**
 * Resolved runtime representation of a provider extension.
 * @category Extension contracts
 */
export type RuntimeProviderExtension = RuntimeExtensionCommon & {
  /** Discriminator describing the kind of runtime provider extension. */
  kind: "provider";

  /** Target contract addressed by this runtime provider extension. */
  target: {
    provider: string;
  };
};

/**
 * Union of all resolved extension contribution kinds delivered at runtime.
 * @category Extension contracts
 */
export type RuntimeExtension =
  | RuntimeUiExtension
  | RuntimeOperationHookExtension
  | RuntimeEventHandlerExtension
  | RuntimeProviderExtension;

/**
 * Project a resolved runtime extension onto the fields shared by every extension kind.
 * @category Extension contracts
 * @param extension Resolved runtime extension to project.
 * @returns The shared runtime extension fields.
 */
export function runtimeExtensionCommon(
  extension: RuntimeExtension,
): RuntimeExtensionCommon {
  return extension;
}
