import type {
  EventExtensionTargetToken,
  ExtensionContractRequirement,
  ExtensionSurface,
  OperationExtensionPhase,
  OperationExtensionTargetToken,
  PluginKey,
  ProviderExtensionTargetToken,
  UiExtensionTargetToken,
} from "@plugmatica/core-sdk";
import type { ComponentType } from "react";

import type {
  EventHandlerModule,
  ExtensionLifecycleHooks,
  OperationHookModule,
  ProviderModule,
  StructuredUiExtensionModule,
} from "./types";

/**
 * Callable action exposed through a semantic `defineActions()` collection.
 *
 * @param args Arguments accepted by the concrete action implementation.
 * @returns Value returned by the concrete action implementation.
 */
export type PluginAction = (...args: any[]) => any;
/**
 * Read-only map of semantic action keys to plugin action implementations.
 */
export type PluginActionMap = Readonly<Record<string, PluginAction>>;

/**
 * Declare semantic actions while preserving their static keys for the frontend compiler.
 * The helper is a runtime no-op and returns the exact object passed to it.
 *
 * @param actions Action implementations keyed by their stable semantic action name.
 * @returns The unchanged action map with literal keys/types preserved.
 *
 * @example
 * ```ts
 * const actions = defineActions({
 *   save: async () => saveCustomer(),
 *   refresh: async () => reloadCustomer(),
 * });
 * ```
 */
export function defineActions<const TActions extends PluginActionMap>(
  actions: TActions,
): TActions {
  return actions;
}

/**
 * Mark a compile-time collection as intentional repeated instances of one semantic surface.
 *
 * @param items Static items that deliberately share one extension identity and use `instanceKey` at runtime.
 * @returns The unchanged collection with literal tuple/array types preserved.
 */
export function defineRepeatedInstances<
  const TItems extends readonly unknown[],
>(items: TItems): TItems {
  return items;
}

type CapabilityResolvedTarget<TTarget> = Extract<
  TTarget,
  { readonly resolution: "capability" }
>;

type CapabilityTargetBase<
  TContract extends ExtensionContractRequirement,
  TRequired extends boolean,
> = {
  readonly contract: TContract;
  readonly required?: TRequired;
};

/**
 * Declare an extension target by public runtime capability rather than by a
 * concrete provider plugin package. The runtime resolves exactly one compatible
 * installed provider before exposing the contribution.
 */
export const extensionTarget = {
  ui<
    const TSurface extends ExtensionSurface,
    const TKey extends string,
    const TPoint extends string,
    const TContract extends ExtensionContractRequirement,
    const TRequired extends boolean = true,
  >(
    target: CapabilityTargetBase<TContract, TRequired> & {
      readonly surface: TSurface;
      readonly key: TKey;
      readonly point: TPoint;
    },
  ): CapabilityResolvedTarget<
    UiExtensionTargetToken<PluginKey, string, TSurface, TKey, TPoint, TContract>
  > & { readonly required: TRequired } {
    return {
      __pmTarget: "ui",
      resolution: "capability",
      required: target.required ?? true,
      surface: target.surface,
      key: target.key,
      point: target.point,
      contract: target.contract,
    } as CapabilityResolvedTarget<
      UiExtensionTargetToken<
        PluginKey,
        string,
        TSurface,
        TKey,
        TPoint,
        TContract
      >
    > & { readonly required: TRequired };
  },
  operation<
    const TSurface extends ExtensionSurface,
    const TKey extends string,
    const TOperation extends string,
    const TContract extends ExtensionContractRequirement,
    const TRequired extends boolean = true,
  >(
    target: CapabilityTargetBase<TContract, TRequired> & {
      readonly surface: TSurface;
      readonly key: TKey;
      readonly operation: TOperation;
    },
  ): CapabilityResolvedTarget<
    OperationExtensionTargetToken<
      PluginKey,
      string,
      TSurface,
      TKey,
      TOperation,
      TContract
    >
  > & { readonly required: TRequired } {
    return {
      __pmTarget: "operation",
      resolution: "capability",
      required: target.required ?? true,
      surface: target.surface,
      key: target.key,
      operation: target.operation,
      contract: target.contract,
    } as CapabilityResolvedTarget<
      OperationExtensionTargetToken<
        PluginKey,
        string,
        TSurface,
        TKey,
        TOperation,
        TContract
      >
    > & { readonly required: TRequired };
  },
  event<
    const TEvent extends string,
    const TContract extends ExtensionContractRequirement,
    const TRequired extends boolean = true,
  >(
    target: CapabilityTargetBase<TContract, TRequired> & {
      readonly event: TEvent;
    },
  ): CapabilityResolvedTarget<
    EventExtensionTargetToken<unknown, PluginKey, string, TEvent, TContract>
  > & { readonly required: TRequired } {
    return {
      __pmTarget: "event",
      resolution: "capability",
      required: target.required ?? true,
      event: target.event,
      contract: target.contract,
    } as CapabilityResolvedTarget<
      EventExtensionTargetToken<unknown, PluginKey, string, TEvent, TContract>
    > & { readonly required: TRequired };
  },
  provider<
    const TProvider extends string,
    const TContract extends ExtensionContractRequirement,
    const TRequired extends boolean = true,
  >(
    target: CapabilityTargetBase<TContract, TRequired> & {
      readonly provider: TProvider;
    },
  ): CapabilityResolvedTarget<
    ProviderExtensionTargetToken<
      unknown,
      unknown,
      PluginKey,
      string,
      TProvider,
      TContract
    >
  > & { readonly required: TRequired } {
    return {
      __pmTarget: "provider",
      resolution: "capability",
      required: target.required ?? true,
      provider: target.provider,
      contract: target.contract,
    } as CapabilityResolvedTarget<
      ProviderExtensionTargetToken<
        unknown,
        unknown,
        PluginKey,
        string,
        TProvider,
        TContract
      >
    > & { readonly required: TRequired };
  },
} as const;

/** Public UI target accepted from either a generated direct target or a capability selector. */
export type UiExtensionTarget = UiExtensionTargetToken;
/**
 * Infer the structured contribution value carried by a generated UI target token.
 */
export type UiContributionOf<TTarget> = TTarget extends {
  readonly __contribution?: infer TContribution;
}
  ? TContribution
  : unknown;
/**
 * Generated provider target token carrying provider request and value types.
 */
export type ProviderTarget<
  TRequest = unknown,
  TValue = unknown,
> = ProviderExtensionTargetToken<TRequest, TValue>;
/**
 * Generated event target token carrying the event payload type.
 */
export type EventHandlerTarget<TPayload = unknown> =
  EventExtensionTargetToken<TPayload>;
/**
 * Generated operation target token carrying operation payload and result types.
 */
export type OperationHookTarget<
  TPayload = unknown,
  TResult = unknown,
> = OperationExtensionTargetToken & {
  /** Type-only operation payload/result carriers for specialised target packages. */
  readonly __payload?: TPayload;
  /**
   * Type-only operation result carrier for specialised target packages.
   */
  readonly __result?: TResult;
};

/**
 * React component type accepted by a renderable Plugmatica UI extension.
 */
export type DefinedExtensionComponent = ComponentType;

/**
 * Optional compiler-owned contribution metadata. `module` is the stable Module
 * Federation expose name; target protocol fields come exclusively from the
 * generated token. `contribution` is an escape hatch for preserving the
 * contribution key when a module expose is renamed.
 */
export type ExtensionContributionDefinition = {
  /**
   * Module Federation expose name or generated contribution module path.
   */
  readonly module?: `./${string}`;
  /**
   * Optional stable contribution key retained when a module expose is renamed.
   */
  readonly contribution?: string;
  /**
   * Resolved ordering value used to sort contributions.
   */
  readonly order?: number;
  /**
   * Optional human-readable contribution label.
   */
  readonly label?: string | null;
  /**
   * Optional translation key for the contribution label.
   */
  readonly labelKey?: string | null;
  /**
   * Optional permission scope required before the contribution is activated.
   */
  readonly requiredScope?: string | null;
  /**
   * Optional compiler/runtime metadata associated with the contribution.
   */
  readonly metadata?: Readonly<Record<string, unknown>> | null;
};

/**
 * Definition for a UI extension implemented by rendering a React component.
 */
export type RenderableUiExtensionDefinition<
  TTarget extends UiExtensionTarget = UiExtensionTarget,
  TComponent extends DefinedExtensionComponent = DefinedExtensionComponent,
> = ExtensionContributionDefinition & {
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target: TTarget;
  /**
   * React component rendered by a renderable UI extension.
   */
  component: TComponent;
};

/**
 * Structured standard-surface contribution. Use this shape for collection
 * points such as Form.fields, Form.actions, DataTable.columns and Tabs.items.
 * The contribution value is ordinary UI-kit data; target protocol metadata is
 * still supplied entirely by the generated target token.
 */
export type StructuredUiExtensionDefinition<
  TTarget extends UiExtensionTarget = UiExtensionTarget,
  TContribution = UiContributionOf<TTarget>,
  TPayload = unknown,
> = ExtensionContributionDefinition & {
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target: TTarget;
  /**
   * Produce structured contribution data for the target collection point.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Structured contribution value, or a promise resolving to it.
   */
  contribute: StructuredUiExtensionModule<
    TContribution,
    TPayload
  >["contribute"];
  /**
   * Decide whether this extension participates for the current runtime context.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Whether visible condition is satisfied.
   */
  visible?: StructuredUiExtensionModule<TContribution, TPayload>["visible"];
  /**
   * Optional lifecycle hooks for this extension module.
   */
  lifecycle?: ExtensionLifecycleHooks;
};

/**
 * Union of renderable and structured UI extension definition shapes.
 */
export type UiExtensionDefinition<
  TTarget extends UiExtensionTarget = UiExtensionTarget,
  TComponent extends DefinedExtensionComponent = DefinedExtensionComponent,
  TContribution = unknown,
  TPayload = unknown,
> =
  | RenderableUiExtensionDefinition<TTarget, TComponent>
  | StructuredUiExtensionDefinition<TTarget, TContribution, TPayload>;

/** Define a renderable UI contribution whose runtime value is the supplied React component. */
export function defineExtension<
  const TTarget extends UiExtensionTarget,
  TComponent extends DefinedExtensionComponent,
>(definition: RenderableUiExtensionDefinition<TTarget, TComponent>): TComponent;

/** Define a structured contribution for a generated semantic collection point. */
export function defineExtension<
  const TTarget extends UiExtensionTarget,
  TPayload = unknown,
>(
  definition: StructuredUiExtensionDefinition<
    TTarget,
    UiContributionOf<TTarget>,
    TPayload
  >,
): StructuredUiExtensionModule<UiContributionOf<TTarget>, TPayload>;

/**
 * Define a renderable or structured UI extension for a generated target token.
 *
 * Compiler-only target/module metadata is consumed by `plugin-build`; runtime receives
 * the component or structured module expected by the extension host.
 *
 * @param definition Renderable or structured extension definition.
 * @returns Runtime component/module shape consumed by the extension host.
 *
 * @example
 * ```tsx
 * export default defineExtension({
 *   target: customer.detail.tabs.$points.items,
 *   module: "./CustomerDocuments",
 *   component: CustomerDocuments,
 * });
 * ```
 */
export function defineExtension(
  definition: UiExtensionDefinition<
    UiExtensionTarget,
    DefinedExtensionComponent,
    unknown,
    unknown
  >,
): DefinedExtensionComponent | StructuredUiExtensionModule<unknown, unknown> {
  if ("component" in definition) return definition.component;

  const {
    target: _target,
    module: _module,
    contribution: _contribution,
    label: _label,
    labelKey: _labelKey,
    requiredScope: _requiredScope,
    metadata: _metadata,
    contribute,
    visible,
    lifecycle,
  } = definition;

  return {
    contribute: contribute as StructuredUiExtensionModule<
      unknown,
      unknown
    >["contribute"],
    ...(visible
      ? {
          visible: visible as StructuredUiExtensionModule<
            unknown,
            unknown
          >["visible"],
        }
      : {}),
    ...(lifecycle ? { lifecycle } : {}),
  };
}

/**
 * Infer the request type carried by a generated provider target token.
 */
export type ProviderRequestOf<TTarget> =
  TTarget extends ProviderExtensionTargetToken<infer TRequest, any>
    ? TRequest
    : unknown;
/**
 * Infer the provided value type carried by a generated provider target token.
 */
export type ProviderValueOf<TTarget> =
  TTarget extends ProviderExtensionTargetToken<any, infer TValue>
    ? TValue
    : unknown;
/**
 * Infer the event payload type carried by a generated event target token.
 */
export type EventPayloadOf<TTarget> =
  TTarget extends EventExtensionTargetToken<infer TPayload>
    ? TPayload
    : unknown;
/**
 * Infer the operation payload type carried by a generated operation target token.
 */
export type OperationPayloadOf<TTarget> = TTarget extends {
  readonly __payload?: infer TPayload;
}
  ? TPayload
  : unknown;
/**
 * Infer the operation result type carried by a generated operation target token.
 */
export type OperationResultOf<TTarget> = TTarget extends {
  readonly __result?: infer TResult;
}
  ? TResult
  : unknown;

/**
 * Definition of a provider extension for a generated provider target.
 */
export type ProviderDefinition<
  TTarget extends ProviderTarget<any, any> = ProviderTarget,
> = ExtensionContributionDefinition & {
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target: TTarget;
  /**
   * Resolve a value for the targeted provider request.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Provider value for the current request, or a promise resolving to it.
   */
  provide: ProviderModule<
    ProviderRequestOf<TTarget>,
    ProviderValueOf<TTarget>
  >["provide"];
};

/**
 * Define a provider extension using a generated provider target.
 *
 * @param definition Provider target, implementation and optional contribution metadata.
 * @returns The unchanged provider definition consumed by build/runtime tooling.
 *
 * @example
 * ```ts
 * export default defineProvider({
 *   target: customer.$providers.displayName,
 *   module: "./CustomerDisplayName",
 *   provide: ({ request }) => `Customer ${request.customerId}`,
 * });
 * ```
 */
export function defineProvider<const TTarget extends ProviderTarget<any, any>>(
  definition: ProviderDefinition<TTarget>,
): ProviderDefinition<TTarget> {
  return definition;
}

/**
 * Definition of an event-handler extension for a generated event target.
 */
export type EventHandlerDefinition<
  TTarget extends EventHandlerTarget<any> = EventHandlerTarget,
> = ExtensionContributionDefinition & {
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target: TTarget;
  /**
   * Handle one event emitted by the targeted event contract.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  handle: EventHandlerModule<EventPayloadOf<TTarget>>["handle"];
};

/**
 * Define an event-handler extension using a generated event target.
 *
 * @param definition Event target, handler and optional contribution metadata.
 * @returns The unchanged event-handler definition consumed by build/runtime tooling.
 *
 * @example
 * ```ts
 * export const audit = defineEventHandler({
 *   target: customer.$events.saved,
 *   module: "./CustomerSavedAudit",
 *   handle: async ({ payload }) => auditCustomer(payload),
 * });
 * ```
 */
export function defineEventHandler<
  const TTarget extends EventHandlerTarget<any>,
>(
  definition: EventHandlerDefinition<TTarget>,
): EventHandlerDefinition<TTarget> {
  return definition;
}

/**
 * Definition of an operation-hook extension for a generated operation target.
 */
export type OperationHookDefinition<
  TTarget extends OperationHookTarget<any, any> = OperationHookTarget,
> = ExtensionContributionDefinition & {
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target: TTarget;
  /** Optional explicit phase intent; handler presence remains authoritative. */
  phases?: readonly OperationExtensionPhase[];
} & OperationHookModule<
    OperationPayloadOf<TTarget>,
    OperationResultOf<TTarget>
  >;

/**
 * Define an operation-hook extension using a generated operation target.
 *
 * @param definition Operation target, phase handlers and optional contribution metadata.
 * @returns The unchanged operation-hook definition consumed by build/runtime tooling.
 *
 * @example
 * ```ts
 * export const guard = defineOperationHook({
 *   target: customer.detail.form.$operations.submit,
 *   module: "./CustomerSubmitGuard",
 *   before: async ({ payload }) => ({ kind: "continue", payload }),
 * });
 * ```
 */
export function defineOperationHook<
  const TTarget extends OperationHookTarget<any, any>,
>(
  definition: OperationHookDefinition<TTarget>,
): OperationHookDefinition<TTarget> {
  return definition;
}
