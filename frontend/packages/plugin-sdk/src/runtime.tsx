import { useScopedI18n, type TranslationValues } from "@plugmatica/i18n";
import {
  UiExtensionRuntimeProvider,
  type UiExtensionRuntime,
} from "@plugmatica/ui-kit/host";
import * as React from "react";

import { assertExternalNavigationUrl } from "./externalNavigation";

import type {
  PluginApiClient,
  PluginExtensionsApi,
  PluginGuestSessionApi,
  PluginI18nApi,
  PluginNavigationApi,
  PluginManagedResourceApi,
  PluginRenderContext,
  PluginSession,
  PluginWorkflowManagementApi,
  PluginWorkflowRealtimeApi,
} from "./types";

/**
 * Public type contract for plugin runtime.
 */
export type PluginRuntime = {
  /**
   * Scoped plugin render context.
   */
  context: PluginRenderContext;
  /**
   * Plugin-scoped API client.
   */
  api: PluginApiClient;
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
  navigation: PluginNavigationApi;
  /** Narrow host-mediated workflow management capability when granted by the host. */
  workflows?: PluginWorkflowManagementApi;
  /** Resource-scoped workflow realtime subscriptions, only when granted by the host. */
  workflowRealtime?: PluginWorkflowRealtimeApi;
  /** Host-mediated managed-resource capability when granted by the host. */
  managedResources?: PluginManagedResourceApi;
  /**
   * Extension-runtime capability set.
   */
  extensions: PluginExtensionsApi;
};

const defaultNavigation: PluginNavigationApi = {
  navigate(to, options) {
    if (typeof window === "undefined") {
      throw new Error(
        "Plugin navigation is unavailable outside a browser host.",
      );
    }

    if (options?.replace) {
      window.location.replace(to);
    } else {
      window.location.assign(to);
    }
  },
  navigateExternal(url) {
    if (typeof window === "undefined") {
      throw new Error(
        "External navigation is unavailable outside a browser host.",
      );
    }
    window.location.assign(assertExternalNavigationUrl(url));
  },
  currentPath() {
    return typeof window === "undefined"
      ? "/"
      : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  },
  subscribe(listener) {
    if (typeof window === "undefined") return () => undefined;
    window.addEventListener("popstate", listener);
    window.addEventListener("hashchange", listener);
    return () => {
      window.removeEventListener("popstate", listener);
      window.removeEventListener("hashchange", listener);
    };
  },
};

const defaultExtensions: PluginExtensionsApi = {
  registerSurface: () => undefined,
  renderUi: ({ emptyFallback }) => emptyFallback ?? null,
  resolveUi: async () => [],
  runOperation: async ({ payload, execute }) => ({
    status: "completed",
    execution: "owner",
    result: await execute(payload),
  }),
  emitEvent: async () => undefined,
  resolveProviders: async () => [],
  reportDiagnostic: () => undefined,
};

function missingApiMethod(method: string): never {
  throw new Error(
    `Plugin API method '${method}' is not configured. Ensure PluginRenderer receives a scoped API client.`,
  );
}

const defaultApi: PluginApiClient = {
  get: async () => missingApiMethod("GET"),
  getBlob: async () => missingApiMethod("GET Blob"),
  getTransferBlob: async () => missingApiMethod("GET Blob Transfer"),
  uploadTransfer: async () => missingApiMethod("PUT Blob Transfer"),
  getArrayBuffer: async () => missingApiMethod("GET ArrayBuffer"),
  post: async () => missingApiMethod("POST"),
  put: async () => missingApiMethod("PUT"),
  patch: async () => missingApiMethod("PATCH"),
  delete: async () => missingApiMethod("DELETE"),
  getWithMeta: async () => missingApiMethod("GET metadata"),
  postWithMeta: async () => missingApiMethod("POST metadata"),
  putWithMeta: async () => missingApiMethod("PUT metadata"),
  patchWithMeta: async () => missingApiMethod("PATCH metadata"),
  deleteWithMeta: async () => missingApiMethod("DELETE metadata"),
};

/**
 * Create the normalized runtime capabilities consumed by plugin hooks and providers.
 *
 * @param context Scoped runtime context for this callback/operation.
 * @returns Normalized runtime used by `PluginRuntimeProvider` and SDK hooks.
 */
export function createPluginRuntime(
  context: PluginRenderContext,
): PluginRuntime {
  return {
    context,
    api: context.api ?? defaultApi,
    i18n: context.i18n,
    session: context.session,
    guest: context.guest,
    navigation: context.navigation ?? defaultNavigation,
    workflows: context.workflows,
    workflowRealtime: context.workflowRealtime,
    managedResources: context.managedResources,
    extensions: context.extensions ?? defaultExtensions,
  };
}

const PluginRuntimeContext = React.createContext<PluginRuntime | null>(null);

/**
 * Provide one normalized plugin runtime to SDK hooks and the UI extension runtime.
 *
 * @param props Component/provider properties.
 * @returns React provider element that makes the supplied plugin runtime available to descendant SDK hooks.
 */
export function PluginRuntimeProvider({
  value,
  children,
}: {
  value: PluginRuntime;
  children: React.ReactNode;
}) {
  const extensions = value.extensions;
  const extensionEnvironmentKey = value.navigation.currentPath();

  const uiRuntime = React.useMemo<UiExtensionRuntime>(
    () => ({
      ownerPluginIdentifier: value.context.plugin.identifier,
      registerSurface: extensions.registerSurface,
      renderUi: extensions.renderUi,
      resolveUi: extensions.resolveUi,
      runOperation: extensions.runOperation,
      emitEvent: extensions.emitEvent,
      resolveProviders: extensions.resolveProviders,
      reportDiagnostic: extensions.reportDiagnostic,
    }),
    [
      value.context.plugin.identifier,
      extensions.registerSurface,
      extensions.renderUi,
      extensions.resolveUi,
      extensions.runOperation,
      extensions.emitEvent,
      extensions.resolveProviders,
      extensions.reportDiagnostic,
    ],
  );
  return (
    <PluginRuntimeContext.Provider value={value}>
      <UiExtensionRuntimeProvider
        runtime={uiRuntime}
        environmentKey={extensionEnvironmentKey}
      >
        {children}
      </UiExtensionRuntimeProvider>
    </PluginRuntimeContext.Provider>
  );
}

function usePluginRuntime(): PluginRuntime {
  const runtime = React.useContext(PluginRuntimeContext);
  if (!runtime) {
    throw new Error(
      "Plugin runtime is unavailable. Render plugin content through PluginRenderer or PluginRuntimeProvider.",
    );
  }
  return runtime;
}

/**
 * Return the host-supplied render context for the current plugin.
 *
 * @returns Current plugin render context.
 */
export const usePluginContext = () => usePluginRuntime().context;
/**
 * Return the plugin-scoped API client for the current plugin.
 *
 * @returns Current plugin-scoped API client.
 *
 * @example
 * ```tsx
 * const api = usePluginApi();
 * const customer = await api.get<Customer>(`/customers/${customerPid}`);
 * ```
 */
export const usePluginApi = () => usePluginRuntime().api;
/**
 * Return extension-runtime capabilities scoped to the current plugin.
 *
 * @returns Current plugin extension-runtime API.
 */
export const usePluginExtensions = () => usePluginRuntime().extensions;
/**
 * Return the host navigation capability for the current plugin.
 *
 * @returns Current host navigation API.
 *
 * @example
 * ```tsx
 * const navigation = usePluginNavigation();
 * await navigation.navigate(`/customers/${customerPid}`);
 * ```
 */
export const usePluginNavigation = () => usePluginRuntime().navigation;
/** Return workflow management when the host explicitly grants it to this plugin. */
export const usePluginWorkflows = (): PluginWorkflowManagementApi => {
  const workflows = usePluginRuntime().workflows;
  if (!workflows)
    throw new Error(
      "Workflow management capability is unavailable for this plugin.",
    );
  return workflows;
};

/** Optional realtime feature. Missing means the existing REST path stays active. */
export const usePluginWorkflowRealtime = ():
  PluginWorkflowRealtimeApi | undefined => usePluginRuntime().workflowRealtime;

/** Return managed-resource administration when the host explicitly grants it to this plugin. */
export const usePluginManagedResources = (): PluginManagedResourceApi => {
  const managedResources = usePluginRuntime().managedResources;
  if (!managedResources)
    throw new Error(
      "Managed resource capability is unavailable for this plugin.",
    );
  return managedResources;
};

/**
 * Return the translation API scoped to the current plugin namespace.
 * Shared platform vocabulary remains available through `$common` and `$terms`.
 *
 * @returns Scoped translation API for the current plugin.
 *
 * @example
 * ```tsx
 * const { t } = usePluginI18n();
 * return <Button>{t("actions.save")}</Button>;
 * ```
 */
export function usePluginI18n(): PluginI18nApi {
  return useScopedI18n(usePluginRuntime().i18n);
}

/**
 * Props for {@link PluginMessage}.
 *
 * `id` uses the same plugin-local/shared translation-reference rules as
 * {@link usePluginI18n}. Values are forwarded to ICU message formatting.
 */
export type PluginMessageProps = {
  /** Static plugin-local or shared translation reference. */
  id: string;
  /** Optional ICU interpolation/pluralisation values. */
  values?: TranslationValues;
};

/**
 * Render one translated message at the point a static descriptor is rendered.
 *
 * This is intentionally a render-boundary component, not a second translation
 * API. Normal components should continue to call {@link usePluginI18n}. Use
 * `PluginMessage` when a module-level/static descriptor needs translated React
 * content without moving that descriptor into a hook-owning component.
 *
 * The plugin build scanner recognises static `id` values here exactly like
 * `t("...")`, so local and shared catalogue dependencies remain build-time
 * discoverable.
 *
 * @example
 * ```tsx
 * const columns = [
 *   {
 *     accessorKey: "name",
 *     header: () => <PluginMessage id="customers.name" />,
 *   },
 * ];
 * ```
 */
export function PluginMessage({ id, values }: PluginMessageProps) {
  const { t } = usePluginI18n();
  return <>{t(id, values)}</>;
}

/**
 * Return the current plugin session.
 *
 * @returns Current runtime session.
 */
export const usePluginSession = () => usePluginRuntime().session;
/**
 * Return guest-session lifecycle controls when the plugin is running in public or kiosk mode.
 *
 * @returns Guest-session API, or `undefined` for authenticated runtimes.
 */
export const usePluginGuestSession = () => usePluginRuntime().guest;
