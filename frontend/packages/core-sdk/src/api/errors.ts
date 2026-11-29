/**
 * Standard error payload returned by Plugmatica HTTP APIs.
 * @category API DTOs
 */
export type ApiErrorResponse = {
  /** Stable machine-readable error code when one is available. */
  error?: string;
  /** Human-readable error message suitable for diagnostics. */
  message?: string;
  /** Optional structured details supplied by the failing endpoint. */
  details?: unknown;
  /** HTTP status associated with the error when represented in the payload. */
  status?: number;
};
