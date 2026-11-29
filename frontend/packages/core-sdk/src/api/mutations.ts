/**
 * Generic result envelope for mutation-style operations.
 * @category API DTOs
 */
export type MutationResult<T = void> = {
  /** Whether the mutation completed successfully. */
  success: boolean;
  /** Optional result payload produced by the mutation. */
  data?: T;
  /** Optional human-readable outcome message. */
  message?: string;
};
