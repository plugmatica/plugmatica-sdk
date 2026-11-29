import type { ScopeId } from "../ids/scope";

/**
 * Top-level runtime scope descriptor.
 * @category Runtime contracts
 */
export type RuntimeScope = {
  /** Stable identifier for this runtime scope. */
  id: ScopeId;
  /** Human-readable name for this runtime scope. */
  name: string;
  /** Optional URL-safe slug for this runtime scope. */
  slug?: string | null;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
