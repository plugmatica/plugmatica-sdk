/** Check local dialog availability; the owner still enforces permissions and references. */
export function destructiveConfirmDisabled(
  canConfirm: boolean,
  pending: boolean,
  usageLoading: boolean,
): boolean {
  return !canConfirm || pending || usageLoading;
}
