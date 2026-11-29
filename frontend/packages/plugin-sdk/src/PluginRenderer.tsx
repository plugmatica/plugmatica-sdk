import { ScopedI18nGate } from "@plugmatica/i18n";
import {
  Component,
  useEffect,
  useMemo,
  type ErrorInfo,
  type ReactNode,
} from "react";

import {
  createPluginRuntime,
  PluginRuntimeProvider,
  type PluginRuntime,
} from "./runtime";
import type { PluginRenderContext } from "./types";
import {
  preloadFederatedPlugin,
  useFederatedPlugin,
} from "./useFederatedPlugin";

/**
 * Props used by the host-facing `PluginRenderer` component.
 */
export interface PluginRendererProps {
  /**
   * Stable plugin identifier.
   */
  identifier: string;
  /**
   * Module Federation expose name or generated contribution module path.
   */
  module?: string;
  /**
   * Module Federation remote name.
   */
  remoteName?: string;
  /**
   * Resolved Module Federation entry URL.
   */
  remoteUrl?: string;
  /**
   * Scoped plugin render context.
   */
  context: PluginRenderContext;
  /**
   * Content rendered while a plugin/extension module is loading.
   */
  loadingFallback?: ReactNode;
  /**
   * Optional renderer used when a plugin/extension fails.
   *
   * @param error Error passed to the fallback renderer.
   * @returns Result returned by errorFallback.
   */
  errorFallback?: (error: Error) => ReactNode;
}

/**
 * Starts plugin JavaScript and translation loading in parallel, but gates the
 * actual plugin render on the scoped translation namespace. Federated modules
 * must remain side-effect free at module evaluation time and consume i18n from
 * the runtime context during render/lifecycle execution.
 */
/**
 * @param props Component/provider properties.
 * @returns Rendered plugin provider/content state.
 */
export function PluginRenderer({
  identifier,
  module,
  remoteName,
  remoteUrl,
  context,
  loadingFallback = <div>Loading plugin...</div>,
  errorFallback,
}: PluginRendererProps) {
  const runtime = useMemo(() => createPluginRuntime(context), [context]);

  // Start the federated page request immediately while ScopedI18nGate loads the
  // namespace. The inner renderer will reuse the same cached promise once i18n
  // is ready, removing a full network round-trip from cold plugin navigation.
  useEffect(() => {
    void preloadFederatedPlugin(
      identifier,
      module ?? "./plugin",
      remoteUrl,
      remoteName,
    ).catch(() => undefined);
  }, [identifier, module, remoteName, remoteUrl]);

  return (
    <ScopedI18nGate
      api={runtime.i18n}
      fallback={loadingFallback}
      errorFallback={(i18nError) =>
        errorFallback?.(i18nError) ?? (
          <div role="alert">
            Plugin translations failed to load: {i18nError.message}
          </div>
        )
      }
    >
      <FederatedPluginRenderer
        identifier={identifier}
        module={module}
        remoteName={remoteName}
        remoteUrl={remoteUrl}
        runtime={runtime}
        loadingFallback={loadingFallback}
        errorFallback={errorFallback}
      />
    </ScopedI18nGate>
  );
}

function FederatedPluginRenderer({
  identifier,
  module,
  remoteName,
  remoteUrl,
  runtime,
  loadingFallback,
  errorFallback,
}: Omit<PluginRendererProps, "context"> & {
  runtime: PluginRuntime;
  loadingFallback: ReactNode;
}) {
  const { plugin, error, loading, revision } = useFederatedPlugin(
    identifier,
    module,
    remoteUrl,
    remoteName,
  );

  if (error) {
    return (
      <>
        {errorFallback
          ? errorFallback(error)
          : `Error loading plugin: ${error.message}`}
      </>
    );
  }

  if (loading || !plugin) {
    return <>{loadingFallback}</>;
  }

  const PluginComponent = plugin;

  const boundaryKey = [
    identifier,
    remoteName ?? "",
    remoteUrl ?? "",
    module ?? "./plugin",
    // Force a new boundary and component state after an extension's removal,
    // upgrade or reinstall even when its public URL remains unchanged.
    revision,
  ].join(":");

  return (
    <PluginRenderBoundary key={boundaryKey} errorFallback={errorFallback}>
      <PluginRuntimeProvider value={runtime}>
        <PluginComponent />
      </PluginRuntimeProvider>
    </PluginRenderBoundary>
  );
}

type PluginRenderBoundaryProps = {
  children: ReactNode;
  errorFallback?: (error: Error) => ReactNode;
};

type PluginRenderBoundaryState = {
  error: Error | null;
};

class PluginRenderBoundary extends Component<
  PluginRenderBoundaryProps,
  PluginRenderBoundaryState
> {
  state: PluginRenderBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): PluginRenderBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Plugin render failed", error, info);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.errorFallback) return this.props.errorFallback(error);

    return (
      <div role="alert">
        <strong>Plugin failed to render:</strong> {error.message}
      </div>
    );
  }
}
