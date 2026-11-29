export { assertExternalNavigationUrl } from "./externalNavigation";
/*
 * Public frontend plugin SDK entry point. Separately built plugins consume this
 * surface, so an export is not dead merely because runtime-shell does not import it.
 * See `REFACTORING_BOUNDARIES.md` before removing public SDK symbols.
 */

/** Re-export `declareMessages` so plugin message declarations can use one primary SDK import. */
export { declareMessages } from "@plugmatica/i18n";

export {
  createPluginRuntime,
  PluginRuntimeProvider,
  PluginMessage,
  usePluginApi,
  usePluginContext,
  usePluginExtensions,
  usePluginI18n,
  usePluginManagedResources,
  usePluginGuestSession,
  usePluginNavigation,
  usePluginSession,
  usePluginWorkflows,
  usePluginWorkflowRealtime,
} from "./runtime";

export * from "./definitions";
export * from "./entities";
export * from "./routes";
export type { PluginMessageProps, PluginRuntime } from "./runtime";
export type {
  ExtensionRuntimeDiagnostic,
  ExtensionRuntimeErrorCode,
  FederatedPlugin,
  FieldValidationIssue,
  PluginApiClient,
  PluginApiRequestOptions,
  PluginApiResponseMeta,
  PluginExtensionsApi,
  PluginGuestSessionApi,
  PluginI18nApi,
  PluginIdentity,
  PluginNavigationApi,
  PluginNavigationOptions,
  PluginManagedResourceApi,
  PluginRenderContext,
  PluginSession,
  PluginWorkflowManagementApi,
  PluginWorkflowRealtimeApi,
  PluginWorkflowRunChange,
  PluginWorkflowListChange,
  PluginWorkflowListSubscription,
  PluginWorkflowRunSubscription,
  PluginWorkflowRunRealtimeStatus,
} from "./types";
export * from "./workflowNodes";
export * from "./defineWorkflowNode";
export * from "./workflowNodeFields";
