import type { ContextId } from "../ids/context";
import type { ScopeId } from "../ids/scope";

/**
 * Runtime context belonging to a scope.
 * @category Runtime contracts
 */
export type RuntimeContext = {
  /** Stable identifier for this runtime context. */
  id: ContextId;
  /** Scope identifier that owns this runtime context. */
  scopeId: ScopeId;
  /** Human-readable name for this runtime context. */
  name: string;
  /** Optional URL-safe slug for this runtime context. */
  slug?: string | null;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
