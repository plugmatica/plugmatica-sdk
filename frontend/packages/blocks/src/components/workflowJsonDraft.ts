/** Parse a workflow structured literal without passing malformed values to its host. */
export function parseWorkflowJsonDraft(
  text: string,
  expectedType: "object" | "array",
):
  | { ok: true; value: Record<string, unknown> | unknown[]; canonical: string }
  | { ok: false } {
  try {
    const value: unknown = JSON.parse(text);
    if (expectedType === "array") {
      if (!Array.isArray(value)) return { ok: false };
    } else if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value)
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      value: value as Record<string, unknown> | unknown[],
      canonical: JSON.stringify(value, null, 2),
    };
  } catch {
    return { ok: false };
  }
}
