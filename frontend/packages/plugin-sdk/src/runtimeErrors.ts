import type { RuntimeUiExtension } from "@plugmatica/core-sdk";

/**
 * Stable failure codes for federated plugin module loading.
 */
export type FederatedModuleLoadErrorCode =
  | "invalid_module"
  | "federation_unavailable"
  | "remote_unavailable"
  | "stale_manifest_module_mismatch"
  | "empty_module";

/**
 * Normalized error thrown when a federated plugin module cannot be loaded.
 */
export class FederatedModuleLoadError extends Error {
  /**
   * Stable machine-readable code.
   */
  readonly code: FederatedModuleLoadErrorCode;
  /**
   * Identifier of the plugin associated with this operation.
   */
  readonly pluginIdentifier: string;
  /**
   * Module Federation expose name or generated contribution module path.
   */
  readonly module: string;
  /**
   * Resolved Module Federation entry URL.
   */
  readonly remoteUrl?: string;
  /**
   * Module Federation remote name.
   */
  readonly remoteName?: string;
  /**
   * Whether callers may safely retry the failed load/resolve operation.
   */
  readonly retryable: boolean;

  constructor(options: {
    code: FederatedModuleLoadErrorCode;
    message: string;
    pluginIdentifier: string;
    module: string;
    remoteUrl?: string;
    remoteName?: string;
    retryable: boolean;
    cause?: unknown;
  }) {
    super(
      options.message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "FederatedModuleLoadError";
    this.code = options.code;
    this.pluginIdentifier = options.pluginIdentifier;
    this.module = options.module;
    this.remoteUrl = options.remoteUrl;
    this.remoteName = options.remoteName;
    this.retryable = options.retryable;
  }
}

/**
 * Stable failure codes for UI extension resolution and rendering.
 */
export type UiExtensionRuntimeFailureCode =
  | "extension_context_unavailable"
  | "extension_i18n_unavailable"
  | "extension_module_unavailable"
  | "extension_manifest_module_mismatch"
  | "extension_contract_invalid"
  | "extension_visibility_failed"
  | "extension_order_failed"
  | "extension_render_failed";

/**
 * Normalized error associated with one failing runtime UI extension.
 */
export class UiExtensionRuntimeError extends Error {
  /**
   * Stable machine-readable code.
   */
  readonly code: UiExtensionRuntimeFailureCode;
  /**
   * Stable runtime extension identifier.
   */
  readonly extensionId: string;
  /**
   * Extension key associated with this ui extension runtime error.
   */
  readonly extensionKey: string;
  /**
   * Identifier of the plugin associated with this operation.
   */
  readonly pluginIdentifier: string;
  /**
   * Identifier of the plugin whose surface/operation is targeted.
   */
  readonly targetPluginIdentifier: string;
  /**
   * Module Federation expose name or generated contribution module path.
   */
  readonly module: string;
  /**
   * Whether callers may safely retry the failed load/resolve operation.
   */
  readonly retryable: boolean;

  constructor(options: {
    code: UiExtensionRuntimeFailureCode;
    message: string;
    item: RuntimeUiExtension;
    retryable?: boolean;
    cause?: unknown;
  }) {
    super(
      options.message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "UiExtensionRuntimeError";
    this.code = options.code;
    this.extensionId = options.item.id;
    this.extensionKey = options.item.extensionKey;
    this.pluginIdentifier = options.item.pluginIdentifier;
    this.targetPluginIdentifier = options.item.targetPluginIdentifier;
    this.module = options.item.module;
    this.retryable = Boolean(options.retryable);
  }
}

/**
 * Normalize an arbitrary federation failure to `FederatedModuleLoadError`.
 *
 * @param value Input value to normalize/convert.
 * @param context Scoped runtime context for this callback/operation.
 * @returns Result returned by toFederatedModuleLoadError.
 */
export function toFederatedModuleLoadError(
  value: unknown,
  context: {
    pluginIdentifier: string;
    module: string;
    remoteUrl?: string;
    remoteName?: string;
  },
): FederatedModuleLoadError {
  if (value instanceof FederatedModuleLoadError) return value;

  const raw = value instanceof Error ? value.message : String(value);
  const lower = raw.toLowerCase();
  let code: FederatedModuleLoadErrorCode;
  let advice: string;
  let retryable = true;

  if (lower.includes("invalid federated module")) {
    code = "invalid_module";
    retryable = false;
    advice =
      "Use a package expose such as './plugin' or './extensions/customer-tab'.";
  } else if (lower.includes("module federation is not initialized")) {
    code = "federation_unavailable";
    retryable = false;
    advice =
      "Ensure the runtime shell initializes Module Federation before rendering plugins.";
  } else if (
    /not exposed|unknown expose|expose.*not found|module.*not found|cannot find module|does not exist|unknown module/.test(
      lower,
    )
  ) {
    code = "stale_manifest_module_mismatch";
    advice =
      "The runtime manifest and deployed remote appear out of sync. Rebuild/publish the plugin and refresh runtime bootstrap data.";
  } else {
    code = "remote_unavailable";
    advice =
      "Check the plugin remote entry, installation state, network availability, and deployment health, then retry.";
  }

  const remote = context.remoteUrl ? ` from '${context.remoteUrl}'` : "";
  return new FederatedModuleLoadError({
    code,
    pluginIdentifier: context.pluginIdentifier,
    module: context.module,
    remoteUrl: context.remoteUrl,
    remoteName: context.remoteName,
    retryable,
    cause: value,
    message: `Unable to load plugin '${context.pluginIdentifier}' module '${context.module}'${remote}. ${advice} Cause: ${raw}`,
  });
}

/**
 * Create the normalized error used when a federated remote resolves to an empty module.
 *
 * @param context Scoped runtime context for this callback/operation.
 * @returns Result returned by emptyFederatedModuleError.
 */
export function emptyFederatedModuleError(context: {
  pluginIdentifier: string;
  module: string;
  remoteUrl?: string;
  remoteName?: string;
}): FederatedModuleLoadError {
  return new FederatedModuleLoadError({
    code: "empty_module",
    pluginIdentifier: context.pluginIdentifier,
    module: context.module,
    remoteUrl: context.remoteUrl,
    remoteName: context.remoteName,
    retryable: false,
    message: `Plugin '${context.pluginIdentifier}' module '${context.module}' resolved to an empty value. Rebuild the plugin and verify the manifest module expose matches the deployed remote.`,
  });
}

/**
 * Normalize an arbitrary UI extension failure to `UiExtensionRuntimeError`.
 *
 * @param item Runtime extension descriptor being resolved/executed.
 * @param value Input value to normalize/convert.
 * @param phase Runtime phase in which the failure occurred.
 * @returns Result returned by toUiExtensionRuntimeError.
 */
export function toUiExtensionRuntimeError(
  item: RuntimeUiExtension,
  value: unknown,
  phase: "resolve" | "render" = "resolve",
): UiExtensionRuntimeError {
  if (value instanceof UiExtensionRuntimeError) return value;

  if (value instanceof FederatedModuleLoadError) {
    return new UiExtensionRuntimeError({
      code:
        value.code === "stale_manifest_module_mismatch" ||
        value.code === "empty_module"
          ? "extension_manifest_module_mismatch"
          : "extension_module_unavailable",
      item,
      retryable: value.retryable,
      cause: value,
      message: `Extension '${item.id}' from plugin '${item.pluginIdentifier}' could not load module '${item.module}'. ${value.message}`,
    });
  }

  const raw = value instanceof Error ? value.message : String(value);
  return new UiExtensionRuntimeError({
    code:
      phase === "render"
        ? "extension_render_failed"
        : "extension_contract_invalid",
    item,
    retryable: false,
    cause: value,
    message: `Extension '${item.id}' from plugin '${item.pluginIdentifier}' failed during ${phase}. ${raw}`,
  });
}
