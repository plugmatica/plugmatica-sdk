import type { UserId } from "../ids/user";

/**
 * Persisted user descriptor used by shared administration contracts.
 * @category Domain contracts
 */
export type User = {
  /** Stable identifier for this user. */
  id: UserId;
  /** Stable public identity string for this user. */
  pid: string;
  /** Email address associated with this user. */
  email: string;
  /** Human-readable name for this user. */
  name?: string | null;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
