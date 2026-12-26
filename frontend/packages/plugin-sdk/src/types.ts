import type {
  createWorkflowApi,
  createManagedResourceApi,
  ManagedResourceScope,
  WorkflowRunStatus,
  ExtensionSurface,
  OperationExtensionPhase,
  RuntimeEventHandlerExtension,
  RuntimeOperationHookExtension,
  RuntimeProviderExtension,
  RuntimeSession,
  RuntimeUiExtension,
} from "@plugmatica/core-sdk";
import type { ScopedI18nApi } from "@plugmatica/i18n";
import type {
  FormActionContribution,
  FormFieldContribution,
  TabContribution,
  TableColumnContribution,
  WizardStepContribution,
} from "@plugmatica/ui-kit";
import type {
  UiExtensionEventRequest,
  UiExtensionOperationRequest,
  UiExtensionOperationResult,
  UiExtensionProviderRequest,
  UiExtensionRenderRequest,
  UiExtensionResolveRequest,
  UiExtensionRuntime,
  UiExtensionSurfaceDescriptor,
  UiResolvedContribution,
} from "@plugmatica/ui-kit/host";
import type { ComponentType, ReactNode } from "react";

/** HTTP response payload and transport metadata returned by the plugin-scoped API client. */
export type PluginApiResponseMeta<T> = {
  /** Decoded response payload. */
  data: T;
  /** HTTP status code returned by the runtime API. */
  status: number;
  /** HTTP status text returned by the runtime API. */
  statusText: string;
  /** Response headers exposed by the runtime API. */
  headers: Record<string, string>;
  /** Runtime request identifier when supplied by the host. */
  requestId: string | null;
  /** Runtime invocation identifier when supplied by the host. */
  invocationId: string | null;
};

/** Request options accepted by plugin-scoped API calls. */
export type PluginApiRequestOptions = Pick<
  RequestInit,
  "signal" | "cache" | "credentials"
> & {
  /** Additional request headers. */
  headers?: HeadersInit;
};

/**
 * Host-supplied, plugin-scoped network capability.
 *
 * Paths are resolved inside the current plugin's runtime boundary, so plugin code
 * does not need to know host API base URLs or import the shell's concrete client.
 */
export type PluginApiClient = {
  /**
   * Send a GET request and decode the response body.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Decoded response payload.
   */
  get<T>(path: string, options?: PluginApiRequestOptions): Promise<T>;
  /**
   * Send a GET request and return the response as a `Blob`.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Binary response body.
   */
  getBlob(path: string, options?: PluginApiRequestOptions): Promise<Blob>;
  /**
   * Download content from a host-issued browser blob-transfer grant.
   * @param urlPath Host-issued transfer URL path.
   * @param options Optional request settings.
   * @returns Downloaded binary content.
   */
  getTransferBlob(
    urlPath: string,
    options?: PluginApiRequestOptions,
  ): Promise<Blob>;
  /**
   * Upload binary content to a host-issued browser blob-transfer grant.
   * @param urlPath Host-issued transfer URL path.
   * @param body Binary content to upload.
   * @param options Optional request settings.
   * @returns Decoded transfer response payload.
   */
  uploadTransfer<T>(
    urlPath: string,
    body: Blob,
    options?: PluginApiRequestOptions,
  ): Promise<T>;
  /**
   * Send a GET request and return the raw response bytes.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Raw response bytes.
   */
  getArrayBuffer(
    path: string,
    options?: PluginApiRequestOptions,
  ): Promise<ArrayBuffer>;
  /**
   * Send a POST request.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded response payload.
   */
  post<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<T>;
  /**
   * Send a PUT request.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded response payload.
   */
  put<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<T>;
  /**
   * Send a PATCH request.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded response payload.
   */
  patch<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<T>;
  /**
   * Send a DELETE request.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Decoded response payload.
   */
  delete<T>(path: string, options?: PluginApiRequestOptions): Promise<T>;
  /**
   * Send a GET request and retain status/header metadata.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Decoded payload plus response metadata.
   */
  getWithMeta<T>(
    path: string,
    options?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>>;
  /**
   * Send a POST request and retain status/header metadata.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded payload plus response metadata.
   */
  postWithMeta<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>>;
  /**
   * Send a PUT request and retain status/header metadata.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded payload plus response metadata.
   */
  putWithMeta<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>>;
  /**
   * Send a PATCH request and retain status/header metadata.
   * @param path Plugin-scoped runtime API path.
   * @param body Optional request body.
   * @param options Optional request settings.
   * @returns Decoded payload plus response metadata.
   */
  patchWithMeta<T>(
    path: string,
    body?: unknown,
    options?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>>;
  /**
   * Send a DELETE request and retain status/header metadata.
   * @param path Plugin-scoped runtime API path.
   * @param options Optional request settings.
   * @returns Decoded payload plus response metadata.
   */
  deleteWithMeta<T>(
    path: string,
    options?: PluginApiRequestOptions,
  ): Promise<PluginApiResponseMeta<T>>;
};

/**
 * Scoped translation API available to plugin code.
 */
export type PluginI18nApi = ScopedI18nApi;

/**
 * Authenticated or guest runtime session exposed to the current plugin.
 */
export type PluginSession = RuntimeSession;

/**
 * Guest-only lifecycle capability supplied by the host. Authenticated plugin
 * runtimes do not receive this object. The host owns the concrete session
 * transport so plugins can safely finish/reset a public or kiosk interaction
 * without reaching into shell internals.
 */
export type PluginGuestSessionApi = {
  /**
   * Guest session mode selected by the host.
   */
  mode: "public" | "kiosk";
  /**
   * Guest exposure key associated with the current public or kiosk session.
   */
  exposureKey: string;
  /**
   * Reset/finish the current guest interaction and clear host-managed guest session state.
   *
   * @returns Completes when the operation finishes.
   */
  reset(): Promise<void>;
};

/**
 * Stable identity and version of the plugin currently being rendered.
 */
export type PluginIdentity = {
  /**
   * Stable plugin identifier.
   */
  identifier: string;
  /**
   * Plugin package/runtime version.
   */
  version: string;
};

/**
 * Options controlling router-agnostic plugin navigation.
 */
export type PluginNavigationOptions = {
  /**
   * Replace the current history entry instead of pushing a new one.
   */
  replace?: boolean;
};

/** Router-agnostic client navigation supplied by the host runtime. */
export type PluginNavigationApi = {
  /**
   * Navigate to a host route without depending on a specific router implementation.
   *
   * @param to Destination path understood by the host navigation adapter.
   * @param options Optional settings for this operation.
   * @returns Completes when the operation finishes.
   */
  navigate(to: string, options?: PluginNavigationOptions): void | Promise<void>;
  /**
   * Deliberately leave the application for an external HTTPS identity provider.
   * This is NOT SPA route navigation. The host validates the URL and performs
   * the document-level redirect. Optional for non-browser/test hosts.
   */
  navigateExternal?(url: string): void | Promise<void>;
  /**
   * Return the current pathname, query and hash as exposed by the host.
   *
   * @returns Result returned by currentPath.
   */
  currentPath(): string;
  /** Optional host route subscription used by router-agnostic SDK hooks. */
  /**
   * @param listener Callback invoked when the host route changes.
   * @returns Result returned by subscribe.
   */
  subscribe?(listener: () => void): () => void;
};

/**
 * Extension-runtime capabilities exposed to ordinary plugin code.
 */
/** A safe, resource-scoped change indication. No run inputs/outputs are streamed. */
export type PluginWorkflowRunChange = {
  eventId: string;
  cursor: string;
  runPid: string;
  status: WorkflowRunStatus;
};
export type PluginWorkflowRunRealtimeStatus =
  "connecting" | "recovering" | "live" | "disconnected" | "error";
export type PluginWorkflowRunSubscription = {
  /** Await the domain refresh before the gateway cursor is acknowledged. */
  onChange: (change: PluginWorkflowRunChange) => Promise<void> | void;
  onResync: (reason: string) => Promise<void>;
  onStatus?: (status: PluginWorkflowRunRealtimeStatus) => void;
  onError?: (code: string) => void;
};
/** A scope-level change hint, with no run UUID or sensitive run data. */
export type PluginWorkflowListChange = { eventId: string; cursor: string };
export type PluginWorkflowListSubscription = {
  /** MUST refresh the authoritative filtered list/overview before resolving. */
  onChange: (change: PluginWorkflowListChange) => Promise<void> | void;
  onResync: (reason: string) => Promise<void>;
  onStatus?: (status: PluginWorkflowRunRealtimeStatus) => void;
  onError?: (code: string) => void;
};
/** The host authorizes each run or the whole run-list scope. Plugins never
 * receive socket handles, access tokens, or a user-selectable scope. */
export type PluginWorkflowRealtimeApi = {
  subscribeRun(
    runPid: string,
    handlers: PluginWorkflowRunSubscription,
  ): () => void;
  subscribeList(handlers: PluginWorkflowListSubscription): () => void;
};

/**
 * Project the canonical Core SDK client signatures into the host-controlled
 * capability without re-declaring 89 method/response contracts. The host binds
 * scope; plugin code never supplies or chooses it.
 *
 * These transformations are private type machinery, not public SDK helpers.
 */
type CoreWorkflowApi = ReturnType<typeof createWorkflowApi>;
type CoreManagedResourceApi = ReturnType<typeof createManagedResourceApi>;
type BoundScopeFirst<F> = F extends (
  scopeKind: string,
  scopeKey: string,
  ...args: infer Args
) => infer Result
  ? (...args: Args) => Result
  : never;
type BoundScopeAfterPid<F> = F extends (
  pid: string,
  scopeKind: string,
  scopeKey: string,
  ...args: infer Args
) => infer Result
  ? (pid: string, ...args: Args) => Result
  : never;
type BoundScopeAfterPidAndVersion<F> = F extends (
  pid: string,
  version: number,
  scopeKind: string,
  scopeKey: string,
  ...args: infer Args
) => infer Result
  ? (pid: string, version: number, ...args: Args) => Result
  : never;
type BoundScopeInput<F> = F extends (input: infer Input) => infer Result
  ? (input: Omit<Input, "scopeKind" | "scopeKey">) => Result
  : never;
type BoundScopeAfterPidInput<F> = F extends (
  pid: infer Pid,
  input: infer Input,
) => infer Result
  ? (pid: Pid, input: Omit<Input, "scopeKind" | "scopeKey">) => Result
  : never;
type BoundScopeQuery<F> = F extends (query: infer Query) => infer Result
  ? (query?: Omit<Query, "scopeKind" | "scopeKey">) => Result
  : never;
type BoundResourceScope<F> = F extends (
  scope: ManagedResourceScope,
  ...args: infer Args
) => infer Result
  ? (...args: Args) => Result
  : never;

type WorkflowScopeFirst =
  | "listWorkflows"
  | "listTriggerRegistrations"
  | "listScheduleRegistrations"
  | "listWebhookRegistrations"
  | "listNodeTypes"
  | "getOperationsOverview"
  | "getAnalytics"
  | "getWorkflowSettings"
  | "updateWorkflowSettings"
  | "runWorkflowRetentionSweep"
  | "listWorkflowOperations"
  | "listCustomEventContracts"
  | "listApprovalTasks"
  | "listTemplates"
  | "listConfigVariables";
type WorkflowScopeAfterPid =
  | "getTriggerActivity"
  | "setTriggerOperationalEnabled"
  | "setScheduleOperationalEnabled"
  | "setWebhookOperationalEnabled"
  | "rotateWebhookCredential"
  | "getCustomEventContract"
  | "updateCustomEventContract"
  | "deleteCustomEventContract"
  | "getCustomEventContractUsage"
  | "getCustomEventContractHistory"
  | "getApprovalTask"
  | "decideApprovalTask"
  | "getTemplate"
  | "createTemplateVersion"
  | "getConfigVariable"
  | "updateConfigVariable"
  | "deleteConfigVariable"
  | "getConfigVariableUsage"
  | "getConfigVariableHistory";
type WorkflowScopeInput =
  | "createWorkflow"
  | "importWorkflow"
  | "createCustomEventContract"
  | "createTemplate"
  | "importTemplate"
  | "createConfigVariable";
type WorkflowHostMethodName<K> = K extends "listTriggerRegistrations"
  ? "listTriggers"
  : K extends "setTriggerOperationalEnabled"
    ? "setTriggerEnabled"
    : K extends "listScheduleRegistrations"
      ? "listSchedules"
      : K extends "setScheduleOperationalEnabled"
        ? "setScheduleEnabled"
        : K extends "listWebhookRegistrations"
          ? "listWebhooks"
          : K extends "setWebhookOperationalEnabled"
            ? "setWebhookEnabled"
            : K;

/**
 * Narrow host-owned Workflow management capability. The key aliases are the
 * original plugin-facing names, not raw operational Core SDK endpoint names.
 */
export type PluginWorkflowManagementApi = {
  -readonly [
    K in keyof CoreWorkflowApi as WorkflowHostMethodName<K>
  ]: K extends WorkflowScopeFirst
    ? BoundScopeFirst<CoreWorkflowApi[K]>
    : K extends WorkflowScopeAfterPid
      ? BoundScopeAfterPid<CoreWorkflowApi[K]>
      : K extends "getTemplateVersion" | "exportTemplate"
        ? BoundScopeAfterPidAndVersion<CoreWorkflowApi[K]>
        : K extends WorkflowScopeInput
          ? BoundScopeInput<CoreWorkflowApi[K]>
          : K extends "instantiateTemplate"
            ? BoundScopeAfterPidInput<CoreWorkflowApi[K]>
            : K extends "listRuns"
              ? BoundScopeQuery<CoreWorkflowApi[K]>
              : CoreWorkflowApi[K];
};

type ResourceScopeFirst =
  | "listConnections"
  | "getConnection"
  | "setConnectionEnabled"
  | "setConnectionSecret"
  | "deleteConnectionSecret"
  | "testConnection"
  | "reconnectConnection"
  | "startConnectionOAuth"
  | "getConnectionOAuthStatus"
  | "disconnectConnectionOAuth"
  | "getConnectionUsage"
  | "getConnectionDefault"
  | "setConnectionDefault"
  | "clearConnectionDefault"
  | "deleteConnection";

/**
 * Host-mediated management of reusable platform resources, independent of
 * Workflow. Scope stays host-owned and secrets remain write-only.
 */
export type PluginManagedResourceApi = {
  -readonly [K in keyof CoreManagedResourceApi]: K extends ResourceScopeFirst
    ? BoundResourceScope<CoreManagedResourceApi[K]>
    : K extends "upsertConnection"
      ? BoundScopeInput<CoreManagedResourceApi[K]>
      : CoreManagedResourceApi[K];
};

export type PluginExtensionsApi = Pick<
  UiExtensionRuntime,
  | "registerSurface"
  | "renderUi"
  | "resolveUi"
  | "runOperation"
  | "emitEvent"
  | "resolveProviders"
  | "reportDiagnostic"
>;

/**
 * Host-supplied runtime context used to create and render one plugin instance.
 */
export type PluginRenderContext = {
  /**
   * Plugin identifier or plugin identity associated with this value.
   */
  plugin: PluginIdentity;
  /**
   * Plugin-scoped API client.
   */
  api?: PluginApiClient;
  /**
   * Plugin-scoped internationalization API.
   */
  i18n: PluginI18nApi;
  /**
   * Current runtime session.
   */
  session: PluginSession;
  /**
   * Guest-session lifecycle API when running in guest mode.
   */
  guest?: PluginGuestSessionApi;
  /**
   * Host navigation capability.
   */
  navigation?: PluginNavigationApi;
  /** Host-mediated workflow management, supplied only to trusted workflow authoring surfaces. */
  workflows?: PluginWorkflowManagementApi;
  /** Optional host-owned workflow run realtime subscription capability. */
  workflowRealtime?: PluginWorkflowRealtimeApi;
  /** Host-mediated shared resource management, supplied only to trusted composition surfaces. */
  managedResources?: PluginManagedResourceApi;
  /**
   * Extension-runtime capability set.
   */
  extensions?: PluginExtensionsApi;
};

/**
 * React component type exported by a federated plugin module.
 */
export type FederatedPlugin = ComponentType;

/**
 * Stable diagnostic codes emitted by the frontend extension runtime.
 */
export type ExtensionRuntimeErrorCode =
  | "extension_load_failed"
  | "extension_contract_invalid"
  | "extension_visibility_failed"
  | "extension_order_failed"
  | "extension_render_failed"
  | "operation_hook_load_failed"
  | "operation_hook_failed"
  | "event_handler_load_failed"
  | "event_handler_failed"
  | "provider_load_failed"
  | "provider_failed";

/**
 * Structured diagnostic emitted when extension loading or execution cannot complete normally.
 */
export type ExtensionRuntimeDiagnostic = {
  /**
   * Stable machine-readable code.
   */
  code: ExtensionRuntimeErrorCode;
  /**
   * Human-readable diagnostic/error message.
   */
  message: string;
  /**
   * Stable runtime extension identifier.
   */
  extensionId: string;
  /**
   * Identifier of the plugin associated with this operation.
   */
  pluginIdentifier: string;
  /**
   * Optional structured diagnostic details.
   */
  details?: unknown;
};

/**
 * Runtime context supplied to UI extension lifecycle callbacks.
 */
export type ExtensionLifecycleContext = {
  /**
   * Scoped plugin render context.
   */
  context: PluginRenderContext;
  /**
   * Normalized runtime extension descriptor being executed.
   */
  extension: RuntimeUiExtension;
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
  /** Concrete mounted instance identity; never part of public target matching. */
  instanceKey?: string;
  /** Runtime-only owner context for the concrete mounted instance. */
  extensionContext?: unknown;
  /**
   * Current host route path when known.
   */
  routePath?: string | null;
  /** Aborted when the owning route/surface/instance becomes stale or unloads. */
  signal: AbortSignal;
};

/**
 * Lifecycle context plus the payload supplied to a renderable extension.
 */
export type ExtensionRenderContext<TPayload = unknown> =
  ExtensionLifecycleContext & {
    /** Payload supplied by the host surface or operation for this extension resolution. */
    payload?: TPayload;
  };

/**
 * Structured-contribution context with the plugin-scoped translation function.
 */
export type ExtensionContributionContext<TPayload = unknown> =
  ExtensionRenderContext<TPayload> & {
    /**
     * Plugin-scoped translation function.
     */
    t: ScopedI18nApi["t"];
  };

/**
 * Lifecycle hooks that apply to every registered extension module.
 */
export type ExtensionRegistrationLifecycleHooks = {
  /** Exactly once after a successful registration within one resolver generation. */
  /**
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  onRegister?(context: ExtensionLifecycleContext): void | Promise<void>;
};

/** Lifecycle available only to extensions with a real React mount lifetime. */
export type ExtensionLifecycleHooks = ExtensionRegistrationLifecycleHooks & {
  /**
   * Run when the resolved extension receives a real React mount lifetime.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  onMount?(context: ExtensionLifecycleContext): void | Promise<void>;
  /**
   * Run when the mounted extension is removed.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  onUnmount?(context: ExtensionLifecycleContext): void | Promise<void>;
};

export type ExtensionModuleBase<
  TPayload = unknown,
  TLifecycle extends ExtensionRegistrationLifecycleHooks =
    ExtensionRegistrationLifecycleHooks,
> = {
  id?: string;
  lifecycle?: TLifecycle;
  visible?(
    context: ExtensionRenderContext<TPayload>,
  ): boolean | Promise<boolean>;
  order?(context: ExtensionRenderContext<TPayload>): number | Promise<number>;
  metadata?(
    context: ExtensionRenderContext<TPayload>,
  ): Record<string, unknown> | Promise<Record<string, unknown>>;
};

/**
 * Runtime module contract for a UI extension that renders React content.
 */
export type RenderableUiExtensionModule<TPayload = unknown> =
  ExtensionModuleBase<TPayload, ExtensionLifecycleHooks> & {
    /**
     * Render React content for the resolved UI extension.
     *
     * @param context Scoped runtime context for this callback/operation.
     * @returns Result returned by render.
     */
    render(context: ExtensionRenderContext<TPayload>): ReactNode;
  };

/**
 * Runtime module contract for a UI extension that contributes structured UI data.
 */
export type StructuredUiExtensionModule<
  TContribution = unknown,
  TPayload = unknown,
> = ExtensionModuleBase<TPayload, ExtensionRegistrationLifecycleHooks> & {
  /**
   * Produce structured UI contribution data for the target collection point.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by contribute.
   */
  contribute(
    context: ExtensionContributionContext<TPayload>,
  ): TContribution | Promise<TContribution>;
};

export type FieldsExtensionModule<
  TValues extends Record<string, unknown> = Record<string, unknown>,
> = StructuredUiExtensionModule<
  FormFieldContribution<any>,
  { form: unknown; formKey: string }
>;

export type FormActionsExtensionModule = StructuredUiExtensionModule<
  FormActionContribution,
  { form: unknown; formKey: string }
>;

export type TabsExtensionModule = StructuredUiExtensionModule<TabContribution>;
export type TableColumnsExtensionModule<TRow = unknown> =
  StructuredUiExtensionModule<TableColumnContribution<TRow>>;
export type WizardStepsExtensionModule =
  StructuredUiExtensionModule<WizardStepContribution>;
export type DashboardExtensionModule<TPayload = unknown> =
  RenderableUiExtensionModule<TPayload>;
export type PanelsExtensionModule<TPayload = unknown> =
  RenderableUiExtensionModule<TPayload>;
export type SettingsExtensionModule<TPayload = unknown> =
  RenderableUiExtensionModule<TPayload>;
export type ActionsExtensionModule<TPayload = unknown> =
  RenderableUiExtensionModule<TPayload>;

/**
 * Field-level validation failure returned by an operation validation hook.
 */
export type FieldValidationIssue = {
  /**
   * Entity field referenced by this filter/error.
   */
  field: string;
  /**
   * Human-readable diagnostic/error message.
   */
  message: string;
  /**
   * Stable machine-readable code.
   */
  code?: string;
};

export type OperationHookContext<TPayload = unknown, TResult = unknown> = {
  context: PluginRenderContext;
  extension: RuntimeOperationHookExtension;
  surface: ExtensionSurface;
  surfaceKey: string;
  instanceKey?: string;
  extensionContext?: unknown;
  operation: string;
  phase: OperationExtensionPhase;
  payload: TPayload;
  result?: TResult;
  error?: unknown;
  signal?: AbortSignal;
};

export type OperationDecision<TPayload = unknown, TResult = unknown> =
  | { kind: "continue"; payload?: TPayload }
  | { kind: "cancel"; result?: TResult }
  | { kind: "replace"; result: TResult };

/**
 * Optional phase handlers implemented by an operation-hook extension.
 */
export type OperationHookModule<TPayload = unknown, TResult = unknown> = {
  /**
   * Normalize the operation payload before validation/execution.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by normalize.
   */
  normalize?(
    context: OperationHookContext<TPayload, TResult>,
  ): TPayload | Promise<TPayload>;
  /**
   * Validate the operation payload and return field-level issues.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by validate.
   */
  validate?(
    context: OperationHookContext<TPayload, TResult>,
  ): FieldValidationIssue[] | null | Promise<FieldValidationIssue[] | null>;
  /**
   * Run before the owner operation and optionally continue, cancel or replace it.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by before.
   */
  before?(
    context: OperationHookContext<TPayload, TResult>,
  ):
    | OperationDecision<TPayload, TResult>
    | Promise<OperationDecision<TPayload, TResult>>;
  /**
   * Run after the owner operation and optionally replace its result.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by after.
   */
  after?(
    context: OperationHookContext<TPayload, TResult>,
  ): void | TResult | Promise<void | TResult>;
  /**
   * Observe an owner/hook failure before finalization.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  error?(
    context: OperationHookContext<TPayload, TResult>,
  ): void | Promise<void>;
  /**
   * Run after the operation regardless of success or failure.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  finally?(
    context: OperationHookContext<TPayload, TResult>,
  ): void | Promise<void>;
};

export type FormOperationHookModule<
  TValues = unknown,
  TResult = unknown,
> = OperationHookModule<TValues, TResult>;
export type ActionOperationHookModule<
  TPayload = unknown,
  TResult = unknown,
> = OperationHookModule<TPayload, TResult>;
export type TableOperationHookModule<
  TPayload = unknown,
  TResult = unknown,
> = OperationHookModule<TPayload, TResult>;

/**
 * Runtime module contract for an event-handler extension.
 */
export type EventHandlerModule<TPayload = unknown> = {
  /**
   * Handle one event emitted by the targeted host contract.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Completes when the operation finishes.
   */
  handle(context: {
    context: PluginRenderContext;
    extension: RuntimeEventHandlerExtension;
    event: string;
    payload: TPayload;
    signal?: AbortSignal;
  }): void | Promise<void>;
};

/**
 * Runtime module contract for a provider extension.
 */
export type ProviderModule<TRequest = unknown, TValue = unknown> = {
  /**
   * Resolve a value for one provider request.
   *
   * @param context Scoped runtime context for this callback/operation.
   * @returns Result returned by provide.
   */
  provide(context: {
    context: PluginRenderContext;
    extension: RuntimeProviderExtension;
    provider: string;
    request: TRequest;
    signal?: AbortSignal;
  }): TValue | Promise<TValue>;
};
