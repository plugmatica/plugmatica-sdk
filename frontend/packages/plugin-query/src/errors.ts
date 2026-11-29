/** Operation category attached to a normalized plugin query error. */
export type PluginQueryOperation = "query" | "mutation";

/**
 * Error surfaced by Plugmatica query and mutation helpers.
 *
 * The original thrown value is retained as `cause`; the stable metadata lets
 * plugin UI and diagnostics distinguish data-layer failures without depending
 * on transport-specific error classes.
 */
export class PluginQueryError extends Error {
  /** Stable machine-readable error code for the package. */
  readonly code = "plugin_query_failed" as const;
  /** Identifier of the plugin whose query/mutation failed. */
  readonly pluginIdentifier: string;
  /** Whether the failed operation was a read (`query`) or write (`mutation`). */
  readonly operation: PluginQueryOperation;

  /**
   * Create a normalized plugin query error.
   *
   * @param pluginIdentifier Plugin identifier used to scope the failing operation.
   * @param operation Query or mutation operation category.
   * @param cause Original value thrown by the data operation.
   */
  constructor(
    pluginIdentifier: string,
    operation: PluginQueryOperation,
    cause: unknown,
  ) {
    super(messageFor(cause), { cause });
    this.name = "PluginQueryError";
    this.pluginIdentifier = pluginIdentifier;
    this.operation = operation;
  }
}

/**
 * Convert an arbitrary failure into the stable `PluginQueryError` contract.
 * Existing `PluginQueryError` instances are returned unchanged.
 *
 * @param pluginIdentifier Plugin identifier used to scope the operation.
 * @param operation Query or mutation operation category.
 * @param cause Original thrown value.
 * @returns A normalized error suitable for TanStack Query results and plugin diagnostics.
 *
 * @example
 * ```ts
 * try {
 *   await loadOrders();
 * } catch (error) {
 *   throw toPluginQueryError("acme.orders", "query", error);
 * }
 * ```
 */
export function toPluginQueryError(
  pluginIdentifier: string,
  operation: PluginQueryOperation,
  cause: unknown,
): PluginQueryError {
  if (cause instanceof PluginQueryError) return cause;
  return new PluginQueryError(pluginIdentifier, operation, cause);
}

/**
 * Test whether a thrown value represents request cancellation.
 *
 * Query cancellation is intentionally not wrapped as `PluginQueryError`, so
 * TanStack Query can observe native abort semantics.
 *
 * @param value Value caught from a query operation.
 * @returns `true` when the value is a DOM or Error instance named `AbortError`.
 */
export function isAbortError(value: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" &&
      value instanceof DOMException &&
      value.name === "AbortError") ||
    (value instanceof Error && value.name === "AbortError")
  );
}

function messageFor(value: unknown): string {
  if (value instanceof Error && value.message) return value.message;
  return typeof value === "string" && value
    ? value
    : "Plugin data request failed.";
}
