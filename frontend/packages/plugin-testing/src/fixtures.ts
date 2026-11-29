import type {
  ExtensionContractRequirement,
  CurrentExtensionContract,
  ExtensionSurface,
  RuntimeEventHandlerExtension,
  RuntimeExtension,
  RuntimeOperationHookExtension,
  RuntimeProviderExtension,
  RuntimeUiExtension,
} from "@plugmatica/core-sdk";
import {
  createExtensionIndex,
  type ExtensionIndexReadOnly,
} from "@plugmatica/plugin-sdk/extension-index";

const DEFAULT_CONTRACT: ExtensionContractRequirement = {
  id: "plugmatica.test",
  version: "^1.0.0",
};

type Common = {
  id?: string;
  pluginIdentifier?: string;
  pluginVersion?: string;
  targetPluginIdentifier?: string;
  module?: string;
  order?: number;
  contract?: ExtensionContractRequirement;
};

function common(
  kind: RuntimeExtension["kind"],
  input: Common,
): Omit<RuntimeExtension, "kind" | "target"> {
  const id = input.id ?? `${kind}-fixture`;
  return {
    id,
    pluginIdentifier: input.pluginIdentifier ?? "plugmatica.contributor",
    pluginVersion: input.pluginVersion ?? "1.0.0",
    targetPluginIdentifier: input.targetPluginIdentifier ?? "plugmatica.target",
    extensionKey: id,
    module: input.module ?? `./${id}`,
    order: input.order ?? 100,
    contract: input.contract ?? DEFAULT_CONTRACT,
  } as Omit<RuntimeExtension, "kind" | "target">;
}

/**
 * Creates a UI-extension runtime fixture with deterministic plugin and target defaults.
 *
 * @param input - Optional identity, module, contract, surface, key, and point overrides.
 * @returns A complete runtime UI extension suitable for extension-index and host tests.
 */
export function uiExtensionFixture(
  input: Common & {
    surface?: ExtensionSurface;
    key?: string;
    point?: string;
  } = {},
): RuntimeUiExtension {
  return {
    ...common("ui", input),
    kind: "ui",
    target: {
      surface: input.surface ?? "tabs",
      key: input.key ?? "fixture.tabs",
      point: input.point ?? "items",
    },
  } as RuntimeUiExtension;
}

/**
 * Creates an operation-hook runtime fixture for before/after execution tests.
 *
 * @param input - Optional identity, target, operation, phase, and contract overrides.
 * @returns A complete runtime operation-hook extension.
 */
export function operationHookFixture(
  input: Common & {
    surface?: ExtensionSurface;
    key?: string;
    operation?: string;
    phases?: RuntimeOperationHookExtension["phases"];
  } = {},
): RuntimeOperationHookExtension {
  return {
    ...common("operation_hook", input),
    kind: "operation_hook",
    target: {
      surface: input.surface ?? "form",
      key: input.key ?? "fixture.form",
      operation: input.operation ?? "submit",
    },
    phases: input.phases ?? ["before", "after"],
  } as RuntimeOperationHookExtension;
}

/**
 * Creates an event-handler runtime fixture.
 *
 * @param input - Optional extension metadata and event name overrides.
 * @returns A complete runtime event-handler extension.
 */
export function eventHandlerFixture(
  input: Common & { event?: string } = {},
): RuntimeEventHandlerExtension {
  return {
    ...common("event_handler", input),
    kind: "event_handler",
    target: { event: input.event ?? "fixture.saved" },
  } as RuntimeEventHandlerExtension;
}

/**
 * Creates a provider runtime fixture.
 *
 * @param input - Optional extension metadata and provider name overrides.
 * @returns A complete runtime provider extension.
 */
export function providerFixture(
  input: Common & { provider?: string } = {},
): RuntimeProviderExtension {
  return {
    ...common("provider", input),
    kind: "provider",
    target: { provider: input.provider ?? "fixture.provider" },
  } as RuntimeProviderExtension;
}

/**
 * Builds a read-only extension index from runtime extension fixtures.
 *
 * @param extensions - Runtime extensions to place in the test index.
 * @returns A read-only extension index with the supplied extensions registered.
 */
export function extensionIndexFixture(
  extensions: readonly RuntimeExtension[] = [],
): ExtensionIndexReadOnly {
  return createExtensionIndex(extensions);
}

/**
 * Creates a current extension-contract fixture with empty collections by default.
 *
 * @param overrides - Contract fields to replace in the generated fixture.
 * @returns A complete current extension contract.
 */
export function currentExtensionContractFixture(
  overrides: Partial<CurrentExtensionContract> = {},
): CurrentExtensionContract {
  return {
    surfaces: overrides.surfaces ?? [],
    events: overrides.events ?? [],
    providers: overrides.providers ?? [],
  };
}
