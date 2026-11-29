/**
 * Supported ascending or descending sort directions.
 * @category API DTOs
 */
export type SortDirection = "asc" | "desc";

/**
 * One field-level sorting instruction for an API query.
 * @category API DTOs
 */
export type SortRule = {
  /** Field name used for ordering. */
  field: string;
  /** Ascending or descending ordering for the field. */
  direction: SortDirection;
};
