/**
 * Build a stable tuple key from the supplied key parts without changing their values.
 * @category Query utilities
 * @param parts Ordered values that make up the tuple key.
 * @returns The key parts as a readonly tuple-compatible array.
 */
export function keyOf(...parts: readonly unknown[]) {
  return parts;
}
