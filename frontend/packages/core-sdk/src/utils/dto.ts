/**
 * Utility shape that adds a typed identifier field.
 * @category Utility types
 */
export type WithId<TId extends string | number = number> = {
  /** Stable identifier for this with id. */
  id: TId;
};

/**
 * Utility shape containing optional creation and update timestamps.
 * @category Utility types
 */
export type WithTimestamps = {
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
