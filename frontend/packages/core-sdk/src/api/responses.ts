/**
 * Standard API response envelope containing one data value.
 * @category API DTOs
 */
export type ApiDataResponse<T> = {
  /** Data payload returned by the API. */
  data: T;
};

/**
 * Standard API response envelope containing a list of data values.
 * @category API DTOs
 */
export type ApiListResponse<T> = {
  /** List of data values returned by the API. */
  data: T[];
};

/**
 * Standard API response envelope containing a human-readable message.
 * @category API DTOs
 */
export type ApiMessageResponse = {
  /** Human-readable message returned by the API. */
  message: string;
};
