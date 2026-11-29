import type { ContextId } from "../ids/context";
import type { RoleId } from "../ids/role";

/**
 * Persisted role descriptor, optionally scoped to a runtime context.
 * @category Domain contracts
 */
export type Role = {
  /** Stable identifier for this role. */
  id: RoleId;
  /** Human-readable name for this role. */
  name: string;
  /** Context identifier associated with the record, when context-scoped. */
  contextId?: ContextId | null;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
