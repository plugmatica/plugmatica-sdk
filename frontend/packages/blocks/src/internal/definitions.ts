/** Validate identity-bearing arrays before filtering hidden entries. */
export function assertStableKeys(keys: readonly string[], owner: string): void {
  const seen = new Set<string>();
  for (const key of keys) {
    if (typeof key !== "string" || !key.trim() || key !== key.trim()) {
      throw new Error(
        `${owner}: identities must be non-empty, trimmed strings.`,
      );
    }
    if (seen.has(key))
      throw new Error(`${owner}: duplicate identity '${key}'.`);
    seen.add(key);
  }
}
