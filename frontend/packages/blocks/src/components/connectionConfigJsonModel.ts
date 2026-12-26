/** Validate a JSON config field without treating an array as an object (or vice versa). */
export type ConnectionJsonParseResult =
  | { valid: true; value: Record<string, unknown> | unknown[] }
  | { valid: false };

export function parseConnectionJsonDraft(
  text: string,
  arrayField: boolean,
): ConnectionJsonParseResult {
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      arrayField
        ? Array.isArray(parsed)
        : parsed !== null &&
          typeof parsed === "object" &&
          !Array.isArray(parsed)
    ) {
      return {
        valid: true,
        value: parsed as Record<string, unknown> | unknown[],
      };
    }
  } catch {
    // Keep the draft so the author can correct incomplete JSON.
  }
  return { valid: false };
}
