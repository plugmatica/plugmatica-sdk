/**
 * Pagination metadata accompanying a paginated API response.
 * @category API DTOs
 */
export type PaginationMeta = {
  /** Current one-based page number. */
  page: number;
  /** Maximum number of items requested per page. */
  pageSize: number;
  /** Total number of matching items. */
  total: number;
  /** Total number of pages for the current page size. */
  totalPages: number;
};

/**
 * Generic paginated API response containing items and pagination metadata.
 * @category API DTOs
 */
export type PaginatedResponse<T> = {
  /** Items returned for the current page. */
  items: T[];
  /** Pagination metadata for the response. */
  meta: PaginationMeta;
};
