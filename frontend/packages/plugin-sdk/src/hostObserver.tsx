import type { ExtensionKind, ExtensionSurface } from "@plugmatica/core-sdk";
import * as React from "react";

/**
 * Severity levels emitted by plugin frontend-facet runtime diagnostics.
 */
export type PluginRuntimeEventLevel = "debug" | "info" | "warning" | "error";
/**
 * Runtime subsystems that can emit plugin observer events.
 */
export type PluginRuntimeEventArea =
  | "plugin"
  | "federation"
  | "ui_component"
  | "ui_extension"
  | "operation_hook"
  | "event_handler"
  | "provider"
  | "api"
  | "i18n";

/**
 * Structured frontend runtime event emitted to a host observer.
 */
export type PluginRuntimeEventInput = {
  /**
   * Diagnostic severity.
   */
  level: PluginRuntimeEventLevel;
  /**
   * Runtime subsystem emitting the event.
   */
  area: PluginRuntimeEventArea;
  /**
   * Stable action name describing the runtime activity.
   */
  action: string;
  /**
   * Resolution/job/runtime status.
   */
  status?: "started" | "matched" | "skipped" | "completed" | "failed";
  /**
   * Human-readable diagnostic/error message.
   */
  message: string;
  /**
   * Identifier of the plugin associated with this operation.
   */
  pluginIdentifier?: string;
  /**
   * Identifier of the plugin whose surface/operation is targeted.
   */
  targetPluginIdentifier?: string;
  /**
   * Stable runtime extension identifier.
   */
  extensionId?: string;
  /**
   * Extension kind associated with this plugin runtime event input.
   */
  extensionKind?: ExtensionKind;
  /**
   * Semantic extension surface.
   */
  surface?: ExtensionSurface;
  /**
   * Stable semantic key identifying the concrete surface.
   */
  surfaceKey?: string;
  /**
   * Runtime identity of the concrete mounted surface instance.
   */
  instanceKey?: string;
  /**
   * Extension point within the surface.
   */
  point?: string;
  /**
   * Operation associated with this plugin runtime event input.
   */
  operation?: string;
  /**
   * Operation/extension lifecycle phase.
   */
  phase?: string;
  /**
   * Event contract name.
   */
  event?: string;
  /**
   * Provider contract name.
   */
  provider?: string;
  /**
   * Module Federation expose name or generated contribution module path.
   */
  module?: string;
  /**
   * Current host route path when known.
   */
  routePath?: string | null;
  /**
   * Elapsed duration in milliseconds when measured.
   */
  durationMs?: number;
  /**
   * Correlation identifier connecting related runtime events.
   */
  correlationId?: string;
  /**
   * Optional structured diagnostic details.
   */
  details?: Record<string, unknown>;
};

/**
 * Host observer contract for plugin frontend-facet runtime events.
 */
export interface PluginRuntimeObserver {
  /**
   * Emit one structured runtime event to the host observer.
   *
   * @param event Event contract name.
   */
  emit(event: PluginRuntimeEventInput): void;
}

const PluginRuntimeObserverContext =
  React.createContext<PluginRuntimeObserver | null>(null);

/**
 * Provide a host runtime observer to nested federation/extension infrastructure.
 *
 * @param props Component/provider properties.
 * @returns Provider element wrapping the supplied children.
 */
export function PluginRuntimeObserverProvider({
  observer,
  children,
}: {
  observer: PluginRuntimeObserver | null;
  children: React.ReactNode;
}) {
  return (
    <PluginRuntimeObserverContext.Provider value={observer}>
      {children}
    </PluginRuntimeObserverContext.Provider>
  );
}

/**
 * Return the nearest host runtime observer, if one is configured.
 *
 * @returns Nearest configured observer, or `null` when absent.
 */
export function usePluginRuntimeObserver(): PluginRuntimeObserver | null {
  return React.useContext(PluginRuntimeObserverContext);
}
