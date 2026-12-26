import type { ReactNode } from "react";

/** Keep zero/false distinct from missing; the owning plugin formats complex values. */
export function resolveDetailDisplayValue(
  value: ReactNode,
  emptyValue: ReactNode,
  yes: string,
  no: string,
): ReactNode {
  if (value === null || value === undefined || value === "") return emptyValue;
  if (typeof value === "boolean") return value ? yes : no;
  return value;
}
