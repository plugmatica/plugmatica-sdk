/** Private shared mechanics for the two frontend extension runtime owners. */
export function pickExtensionCandidate(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if ("extension" in record) return pickExtensionCandidate(record.extension);
  if ("default" in record) return pickExtensionCandidate(record.default);
  return record;
}

export function extensionRuntimeNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function extensionErrorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
