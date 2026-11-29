import type { RuntimeExtension, RuntimeSession } from "@plugmatica/core-sdk";
import {
  createPluginRuntime,
  PluginRuntimeProvider,
  type PluginApiClient,
  type PluginGuestSessionApi,
  type PluginExtensionsApi,
  type PluginNavigationApi,
  type PluginRenderContext,
} from "@plugmatica/plugin-sdk";
import {
  createExtensionIndex,
  type ExtensionIndexReadOnly,
} from "@plugmatica/plugin-sdk/extension-index";
import {
  ExtensionExecutionRuntime,
  ExtensionHost,
  UiExtensionResolver,
  type FederatedModuleLoader,
} from "@plugmatica/plugin-sdk/host";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RenderOptions, RenderResult } from "@testing-library/react";
import { render } from "@testing-library/react";
import * as React from "react";

import { createMockI18n, createMockScopedPluginApi } from "./mocks";
import {
  createInMemoryModuleRegistry,
  type InMemoryModuleRegistry,
} from "./modules";

/** Runtime bundle returned by `createFakePluginRuntime`. */
export type FakePluginRuntime = ReturnType<typeof createFakePluginRuntime>;

/** Testing Library render result augmented with the fake Plugmatica runtime bundle. */
export type PluginRenderResult = RenderResult & FakePluginRuntime;

/** Options used to assemble a fake plugin runtime for hook/component tests. */
export type FakePluginRuntimeOptions = {
  /** Plugin identifier exposed through the owner render context. */
  pluginIdentifier?: string;
  /** Plugin version exposed through the owner render context. */
  pluginVersion?: string;
  /** Runtime extensions visible to the fake extension index and execution runtime. */
  extensions?: readonly RuntimeExtension[];
  /** Federated modules available to contributed UI/providers/hooks during tests. */
  modules?: InMemoryModuleRegistry;
  /** Plugin-scoped API implementation. Defaults to a permissive empty-object mock. */
  api?: PluginApiClient;
  /** Runtime session visible to plugin hooks. Defaults to a deterministic active user. */
  session?: RuntimeSession;
  /** Optional guest-session lifecycle supplied by a public/kiosk host. */
  guest?: PluginGuestSessionApi;
  /** Navigation implementation exposed through the plugin render context. */
  navigation?: PluginNavigationApi;
  /** Current route path or route-path supplier used by UI extension resolution. */
  routePath?: string | (() => string);
  /** React Query client. A retry-disabled client is created when omitted. */
  queryClient?: QueryClient;
};

const defaultSession: RuntimeSession = {
  actor: { pid: "test-actor", kind: "user", displayName: "Test User" },
  user: {
    pid: "test-user",
    email: "test@plugmatica.local",
    name: "Test User",
    locale: "en",
    avatarPath: null,
    status: "active",
  },
  guest: null,
};

/**
 * Creates a self-contained plugin frontend-facet runtime for tests without a runtime-shell host.
 * The result includes render context, extension resolution/execution, federated modules,
 * and a retry-disabled React Query client.
 *
 * @param options - Runtime identity, API, session, navigation, extension, module and query overrides.
 * @returns A fake runtime bundle suitable for providers, hooks, extension execution and assertions.
 *
 * @example
 * ```tsx
 * const fake = createFakePluginRuntime({
 *   pluginIdentifier: "acme.customers",
 *   extensions: [uiExtensionFixture()],
 * });
 * expect(fake.context.plugin.identifier).toBe("acme.customers");
 * ```
 */
export function createFakePluginRuntime(
  options: FakePluginRuntimeOptions = {},
) {
  const target = options.pluginIdentifier ?? "plugmatica.test";
  const index = createExtensionIndex(options.extensions ?? []);
  const modules = options.modules ?? createInMemoryModuleRegistry();
  const context: PluginRenderContext = {
    plugin: { identifier: target, version: options.pluginVersion ?? "1.0.0" },
    api:
      options.api ?? createMockScopedPluginApi({ defaultHandler: () => ({}) }),
    i18n: createMockI18n(target),
    session: options.session ?? defaultSession,
    guest: options.guest,
    navigation: options.navigation,
  };
  const sourceContext = (item: {
    pluginIdentifier: string;
  }): PluginRenderContext => ({
    ...context,
    plugin: { identifier: item.pluginIdentifier, version: "1.0.0" },
    i18n: createMockI18n(item.pluginIdentifier),
  });
  const loadModule: FederatedModuleLoader = modules.loadModule;
  const resolver = new UiExtensionResolver({
    targetPluginIdentifier: target,
    extensionIndex: index,
    ownerContext: context,
    resolveRemote: () => null,
    resolveContext: sourceContext,
    loadModule,
    routePath: options.routePath,
  });
  const execution = new ExtensionExecutionRuntime({
    targetPluginIdentifier: target,
    extensionIndex: index,
    ownerContext: context,
    resolveRemote: () => null,
    resolveContext: sourceContext,
    loadModule,
  });
  const extensionApi: PluginExtensionsApi = {
    registerSurface: () => undefined,
    renderUi: (request) => {
      const { surfaceDescriptor: _surfaceDescriptor, ...hostRequest } = request;
      return React.createElement(ExtensionHost, { resolver, ...hostRequest });
    },
    resolveUi: (request) =>
      request.active === false
        ? Promise.resolve([])
        : resolver.resolveContributions(request),
    runOperation: (request) => execution.runOperation(request),
    emitEvent: (request) => execution.emitEvent(request),
    resolveProviders: (request) => execution.resolveProviders(request),
  };
  context.extensions = extensionApi;
  const queryClient =
    options.queryClient ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  return {
    context,
    queryClient,
    runtime: createPluginRuntime(context),
    extensionApi,
    extensionIndex: index as ExtensionIndexReadOnly,
    resolver,
    execution,
    modules,
  };
}

/**
 * Renders React UI inside Plugmatica runtime and React Query providers, returning both
 * Testing Library helpers and the fake runtime used by the render.
 *
 * @param ui - React element to render.
 * @param options - Fake runtime options plus Testing Library render options other than `wrapper`.
 * @returns Testing Library render helpers augmented with the fake plugin runtime bundle.
 *
 * @example
 * ```tsx
 * const view = renderPlugin(<CustomerList />, {
 *   pluginIdentifier: "acme.customers",
 *   api: createMockScopedPluginApi({ defaultHandler: () => [] }),
 * });
 * expect(view.context.plugin.identifier).toBe("acme.customers");
 * ```
 */
export function renderPlugin(
  ui: React.ReactElement,
  options: FakePluginRuntimeOptions & Omit<RenderOptions, "wrapper"> = {},
): PluginRenderResult {
  const {
    pluginIdentifier,
    pluginVersion,
    extensions,
    modules,
    api,
    session,
    guest,
    navigation,
    routePath,
    queryClient,
    ...renderOptions
  } = options;

  const fake = createFakePluginRuntime({
    pluginIdentifier,
    pluginVersion,
    extensions,
    modules,
    api,
    session,
    guest,
    navigation,
    routePath,
    queryClient,
  });

  const rendered = render(
    <QueryClientProvider client={fake.queryClient}>
      <PluginRuntimeProvider value={fake.runtime}>{ui}</PluginRuntimeProvider>
    </QueryClientProvider>,
    renderOptions,
  );

  return {
    ...rendered,
    ...fake,
  };
}
