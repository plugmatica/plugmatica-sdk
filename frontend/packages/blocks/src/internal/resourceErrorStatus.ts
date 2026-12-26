/** Extract the HTTP code without exposing provider-specific error messages. */
export function resourceErrorStatus(error: unknown): number | undefined {
  if (error === null || typeof error !== "object") return undefined;
  const direct = (error as { status?: unknown }).status;
  if (
    typeof direct === "number" &&
    Number.isInteger(direct) &&
    direct >= 100 &&
    direct <= 599
  )
    return direct;
  // Fetch/SDK errors may wrap the response. Keep the same privacy policy for both.
  const response = (error as { response?: unknown }).response;
  if (response === null || typeof response !== "object") return undefined;
  const nested = (response as { status?: unknown }).status;
  return typeof nested === "number" &&
    Number.isInteger(nested) &&
    nested >= 100 &&
    nested <= 599
    ? nested
    : undefined;
}

/** Existing rows must not be exposed for an authorization or missing-record error. */
export function showBackgroundCollectionError(
  error: unknown,
  currentRows: number,
): boolean {
  if (error == null || currentRows <= 0) return false;
  return ![401, 403, 404].includes(resourceErrorStatus(error) ?? 0);
}
